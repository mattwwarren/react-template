import { onlineManager } from '@tanstack/react-query'
import { screen, waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fixture from '@/mocks/fixtures/ory.json'
import { getOryMockCounts } from '@/mocks/handlers/ory'
import {
  cleanupOry,
  RECOVERY_FLOW,
  RECOVERY_UPDATE,
  renderOryActivation,
  SDK_URL,
  SETTINGS_FLOW,
  SETTINGS_UPDATE,
  stubOryEnv,
  WHOAMI,
} from '@/test/ory'
import {
  ACTIVATION_PASSWORD,
  CLEANUP_RETRY_PASSWORD,
  RECOVERY_ID,
  redeemCode,
  SETTINGS_ID,
  setPassword,
  submitCode,
} from '@/test/oryActivation'
import { server } from '@/test/setup'

const SIGNED_IN = /password set\. sign in with your new password\./i

beforeEach(stubOryEnv)

afterEach(() => {
  onlineManager.setOnline(true)
  cleanupOry()
  sessionStorage.clear()
})

async function reachPassword() {
  const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
  await redeemCode(view.user)
  return view
}

function refuseWrite(status: number, id: string) {
  server.use(http.post(SETTINGS_UPDATE, () => HttpResponse.json({ error: { id } }, { status })))
}

async function signOut(view: Awaited<ReturnType<typeof reachPassword>>) {
  await view.user.click(await screen.findByRole('button', { name: /sign out and go to sign in/i }))
  expect(await screen.findByRole('button', { name: /^sign in$/i })).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: /dashboard/i })).not.toBeInTheDocument()
  expect(getOryMockCounts().logoutCompletions).toBe(1)
}

describe('Ory invite activation failures', () => {
  it('asks to check the invitation when the code write was lost and nobody is signed in', async () => {
    server.use(
      http.post(RECOVERY_UPDATE, () => HttpResponse.error()),
      http.get(WHOAMI, () => new HttpResponse(null, { status: 401 }))
    )
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
    await submitCode(view.user)

    expect(await screen.findByRole('alert')).toHaveTextContent(/could not confirm the code/i)
    expect(screen.getByLabelText(/recovery code/i)).toBeInTheDocument()
  })

  it.each([
    [403, 'session_refresh_required'],
    [410, 'self_service_flow_expired'],
  ])('ends the recovery session on request after a %i %s refusal', async (status, id) => {
    refuseWrite(status, id)
    const view = await reachPassword()
    await setPassword(view.user)

    expect(await screen.findByRole('alert')).toHaveTextContent(/password was not changed/i)
    expect(screen.queryByLabelText(/^password$/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /sign in/i })).not.toBeInTheDocument()
    expect(getOryMockCounts().logoutFlowCreations).toBe(0)
    await signOut(view)
    expect(screen.queryByText(SIGNED_IN)).not.toBeInTheDocument()
  })

  it('links to sign-in when the refused write found no session left', async () => {
    refuseWrite(401, 'session_inactive')
    const view = await reachPassword()
    let reads = 0
    server.use(
      // The pre-write check still finds the session; every later read does not.
      http.get(WHOAMI, () => {
        reads += 1
        return reads === 1 ? undefined : new HttpResponse(null, { status: 401 })
      })
    )
    await setPassword(view.user)

    expect(await screen.findByRole('link', { name: /return to sign in/i })).toBeInTheDocument()
    expect(getOryMockCounts().logoutFlowCreations).toBe(0)
  })

  it('starts a new settings flow after a CSRF refusal without replaying the password', async () => {
    let writes = 0
    server.use(
      http.post(SETTINGS_UPDATE, () => {
        writes += 1
        return HttpResponse.json({ error: { id: 'security_csrf_violation' } }, { status: 403 })
      })
    )
    const view = await reachPassword()
    await setPassword(view.user)

    expect(await screen.findByText(/nothing was changed/i)).toHaveFocus()
    expect(screen.getByLabelText(/^password$/i)).toHaveValue('')
    expect(writes).toBe(1)
  })

  it('says a saved password was saved after a reload and signs out on request', async () => {
    const first = await reachPassword()
    await setPassword(first.user, CLEANUP_RETRY_PASSWORD)
    await screen.findByRole('button', { name: /retry cleanup/i })
    first.unmount()

    const view = renderOryActivation(`/settings?flow=${SETTINGS_ID}`)

    const saved = await screen.findByText(/your password was saved/i)
    expect(saved).toHaveAttribute('role', 'status')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Password saved' })).toBeInTheDocument()
    expect(screen.queryByText(/choose a password/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /sign in/i })).not.toBeInTheDocument()
    await view.user.click(
      await screen.findByRole('button', { name: /sign out and go to sign in/i })
    )
    expect(await screen.findByText(SIGNED_IN)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /dashboard/i })).not.toBeInTheDocument()
  })

  it('replaces a used-up recovery form with a way back', async () => {
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
    await submitCode(view.user, '999999')

    expect(await screen.findByRole('alert')).toHaveTextContent(/ask the operator for a new/i)
    expect(screen.queryByRole('button', { name: /continue/i })).not.toBeInTheDocument()
    expect(await screen.findByRole('link', { name: /return to sign in/i })).toBeInTheDocument()
  })

  it('focuses the message again for an identical rejection', async () => {
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await submitCode(view.user, '000000')
      await waitFor(() =>
        expect(screen.getByRole('alert')).toHaveTextContent(/recovery code is invalid/i)
      )
      await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus())
    }
  })

  it('announces a repeated offline submit again', async () => {
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
    await screen.findByLabelText(/recovery code/i)
    onlineManager.setOnline(false)
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await submitCode(view.user)
      await waitFor(() => expect(screen.getByText(/device is offline/i)).toHaveFocus())
    }
    expect(getOryMockCounts().recoverySubmissions).toBe(0)
  })

  it.each([
    ['the connection fails', () => HttpResponse.error()],
    ['Kratos answers 500', () => new HttpResponse(null, { status: 500 })],
  ])('reads the flow again on request when %s', async (_when, failure) => {
    server.use(http.get(RECOVERY_FLOW, failure, { once: true }))
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)

    await view.user.click(await screen.findByRole('button', { name: /try again/i }))

    expect(await screen.findByLabelText(/recovery code/i)).toBeInTheDocument()
    expect(getOryMockCounts().recoverySubmissions).toBe(0)
  })

  it('offers no retry for an expired flow', async () => {
    renderOryActivation('/recovery?flow=synthetic-expired-flow')

    expect(await screen.findByRole('alert')).toHaveTextContent(/expired or already used/i)
    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument()
  })

  it('reconciles before writing again when neither the write nor whoami answered', async () => {
    const view = await reachPassword()
    let writes = 0
    let sessionReads = 0
    server.use(
      http.post(
        SETTINGS_UPDATE,
        () => {
          writes += 1
          return HttpResponse.error()
        },
        { once: true }
      ),
      http.get(WHOAMI, () => {
        sessionReads += 1
        return sessionReads === 2 ? HttpResponse.error() : undefined
      })
    )
    await setPassword(view.user)
    expect(await screen.findByText(/could not confirm whether the password/i)).toHaveFocus()
    expect(screen.getByLabelText(/^password$/i)).toHaveValue('')

    const settings = structuredClone(fixture.settingsSuccess)
    settings.ui.action = `${SDK_URL}/self-service/settings?flow=next`
    server.use(http.get(SETTINGS_FLOW, () => HttpResponse.json(settings)))
    await setPassword(view.user, ACTIVATION_PASSWORD)

    expect(await screen.findByText(/earlier attempt was saved/i)).toBeInTheDocument()
    expect(writes).toBe(1)
    expect(getOryMockCounts().passwordSubmissions).toBe(0)
  })
})
