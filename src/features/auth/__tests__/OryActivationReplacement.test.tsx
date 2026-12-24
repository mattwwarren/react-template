import { onlineManager } from '@tanstack/react-query'
import { act, screen, waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getOryMockCounts } from '@/mocks/handlers/ory'
import { makeSession, oryMockState, scenario, setMockSession } from '@/mocks/handlers/oryState'
import { apiUrl } from '@/mocks/handlers/utils'
import { cleanupOry, renderOryActivation, SETTINGS_FLOW, stubOryEnv, WHOAMI } from '@/test/ory'
import { CSRF_ROTATED_PASSWORD, RECOVERY_ID, redeemCode, setPassword } from '@/test/oryActivation'
import { server } from '@/test/setup'

const SETTINGS_CREATE = apiUrl('/__ory/self-service/settings/browser')
const RETRY = 'Retry loading password form'

beforeEach(stubOryEnv)

afterEach(() => {
  onlineManager.setOnline(true)
  cleanupOry()
  sessionStorage.clear()
})

async function reachFailedReplacement() {
  oryMockState.failNextSettingsFlowCreation = 'network'
  const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
  await redeemCode(view.user)
  await setPassword(view.user, CSRF_ROTATED_PASSWORD)
  await screen.findByRole('button', { name: RETRY })
  return view
}

describe('Ory invite activation replacement form', () => {
  it('fails into the retryable state while offline and creates nothing on reconnect', async () => {
    const view = await reachFailedReplacement()
    let attempts = 0
    server.use(
      http.get(SETTINGS_CREATE, () => {
        attempts += 1
        return HttpResponse.error()
      })
    )
    onlineManager.setOnline(false)

    await view.user.click(screen.getByRole('button', { name: RETRY }))

    await waitFor(() => expect(attempts).toBe(1))
    const retry = screen.getByRole('button', { name: RETRY })
    await waitFor(() => expect(retry).toHaveAttribute('aria-disabled', 'false'))
    expect(screen.getByRole('button', { name: /sign out and go to sign in/i })).toHaveAttribute(
      'aria-disabled',
      'false'
    )

    onlineManager.setOnline(true)
    await new Promise((resolve) => setTimeout(resolve, 50))

    expect(attempts).toBe(1)
    expect(getOryMockCounts().passwordSubmissions).toBe(1)
  })

  it('stays retryable when the connection drops while the new flow body is read', async () => {
    server.use(
      http.get(
        SETTINGS_CREATE,
        () =>
          new HttpResponse(
            new ReadableStream({
              start(controller) {
                controller.enqueue(new TextEncoder().encode('{"id":'))
                controller.error(new TypeError('terminated'))
              },
            }),
            { headers: { 'Content-Type': 'application/json' } }
          ),
        { once: true }
      )
    )
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
    await redeemCode(view.user)

    await setPassword(view.user, CSRF_ROTATED_PASSWORD)

    expect(await screen.findByRole('button', { name: RETRY })).toBeInTheDocument()
  })

  it('closes the form when the new flow body is not JSON', async () => {
    server.use(http.get(SETTINGS_CREATE, () => HttpResponse.text('<html>'), { once: true }))
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
    await redeemCode(view.user)

    await setPassword(view.user, CSRF_ROTATED_PASSWORD)

    expect(await screen.findByRole('alert')).toHaveTextContent(/can no longer be used/)
    expect(screen.queryByRole('button', { name: RETRY })).not.toBeInTheDocument()
  })

  it('closes the form when a retry is permanently refused', async () => {
    const view = await reachFailedReplacement()
    oryMockState.failNextSettingsFlowCreation = 403

    await view.user.click(screen.getByRole('button', { name: RETRY }))

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Your password was not changed and this form can no longer be used. Ask the operator for a new invitation.'
      )
    )
    expect(screen.queryByRole('button', { name: RETRY })).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/^password$/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /sign out and go to sign in/i })).toBeInTheDocument()
    expect(getOryMockCounts().settingsFlowCreations).toBe(2)
    expect(getOryMockCounts().passwordSubmissions).toBe(1)
  })

  it('focuses and announces each failed retry', async () => {
    const view = await reachFailedReplacement()
    server.use(http.get(SETTINGS_CREATE, () => HttpResponse.error()))
    const seen = new Set<Element>([screen.getByRole('alert')])

    for (let attempt = 0; attempt < 2; attempt += 1) {
      await view.user.click(screen.getByRole('button', { name: RETRY }))
      await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus())
      seen.add(screen.getByRole('alert'))
    }

    // A new node each time, so identical wording is read out again.
    expect(seen.size).toBe(3)
  })

  /** The reads of the settings flow that replaces the rejected one. */
  function trackNewFlowReads() {
    const ids: (string | null)[] = []
    server.use(
      http.get(SETTINGS_FLOW, ({ request }) => {
        ids.push(new URL(request.url).searchParams.get('id'))
        return undefined
      })
    )
    return ids
  }

  function holdCreation() {
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const seen = { requests: 0 }
    server.use(
      http.get(SETTINGS_CREATE, async () => {
        seen.requests += 1
        await held
        return undefined
      })
    )
    return { seen, release: () => release() }
  }

  function replaceSession() {
    setMockSession(
      makeSession(
        'invitee@example.test',
        'synthetic-replacement-recovery-session',
        'synthetic-identity-789',
        'code_recovery'
      )
    )
  }

  const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 40)))

  it('opens the new flow after an automatic creation', async () => {
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
    await redeemCode(view.user)
    const ids = trackNewFlowReads()

    await setPassword(view.user, CSRF_ROTATED_PASSWORD)

    await waitFor(() => expect(ids).toEqual([scenario.restartedSettingsId]))
  })

  it('opens the new flow after two failed retries', async () => {
    const view = await reachFailedReplacement()
    const ids = trackNewFlowReads()
    let failures = 0
    server.use(
      http.get(SETTINGS_CREATE, () => {
        failures += 1
        return failures <= 2 ? HttpResponse.error() : undefined
      })
    )

    for (let attempt = 0; attempt < 3; attempt += 1) {
      await view.user.click(await screen.findByRole('button', { name: RETRY }))
      await waitFor(() => expect(failures).toBe(attempt + 1))
    }

    expect(await screen.findByLabelText(/^password$/i)).toHaveValue('')
    expect(ids).toEqual([scenario.restartedSettingsId])
    expect(getOryMockCounts().passwordSubmissions).toBe(1)
  })

  it('creates one flow for a double click', async () => {
    const view = await reachFailedReplacement()
    const creation = holdCreation()

    await view.user.dblClick(screen.getByRole('button', { name: RETRY }))
    await settle()
    creation.release()

    expect(await screen.findByLabelText(/^password$/i)).toBeInTheDocument()
    expect(creation.seen.requests).toBe(1)
  })

  it('goes nowhere when the screen leaves while creation is held', async () => {
    const view = await reachFailedReplacement()
    const creation = holdCreation()
    const ids = trackNewFlowReads()
    await view.user.click(screen.getByRole('button', { name: RETRY }))
    await waitFor(() => expect(creation.seen.requests).toBe(1))
    let sessionReads = 0
    server.use(
      http.get(WHOAMI, () => {
        sessionReads += 1
        return undefined
      })
    )

    view.unmount()
    creation.release()
    await settle()

    expect(sessionReads).toBe(0)
    expect(ids).toEqual([])
  })

  it('creates nothing when the session was replaced before the retry', async () => {
    const view = await reachFailedReplacement()
    const created = getOryMockCounts().settingsFlowCreations
    replaceSession()

    await view.user.click(screen.getByRole('button', { name: RETRY }))

    expect(await screen.findByText(/sign-in changed during activation/i)).toBeInTheDocument()
    expect(getOryMockCounts().settingsFlowCreations).toBe(created)
  })

  it('adopts no flow when the session is replaced while creation is held', async () => {
    const view = await reachFailedReplacement()
    const creation = holdCreation()
    const ids = trackNewFlowReads()
    await view.user.click(screen.getByRole('button', { name: RETRY }))
    await waitFor(() => expect(creation.seen.requests).toBe(1))

    replaceSession()
    creation.release()

    expect(await screen.findByText(/sign-in changed during activation/i)).toBeInTheDocument()
    expect(screen.queryByLabelText(/^password$/i)).not.toBeInTheDocument()
    expect(ids).toEqual([])
  })
})
