import { onlineManager } from '@tanstack/react-query'
import { screen, waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getOryMockCounts } from '@/mocks/handlers/ory'
import { oryMockState } from '@/mocks/handlers/oryState'
import { apiUrl } from '@/mocks/handlers/utils'
import { cleanupOry, renderOryActivation, stubOryEnv } from '@/test/ory'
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
})
