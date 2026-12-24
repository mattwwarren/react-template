import { QueryClient } from '@tanstack/react-query'
import { act, screen, waitFor } from '@testing-library/react'
import type userEvent from '@testing-library/user-event'
import { delay, HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getSelectedOrganization, setSelectedOrganization } from '@/lib/organization'
import fixture from '@/mocks/fixtures/ory.json'
import { getOryMockCounts, queueOrySessionIds, resetOryMocks } from '@/mocks/handlers/ory'
import {
  cleanupOry,
  RECOVERY_FLOW,
  renderOryActivation,
  SDK_URL,
  SETTINGS_FLOW,
  SETTINGS_UPDATE,
  stubOryEnv,
} from '@/test/ory'
import { server } from '@/test/setup'

const RECOVERY_ID = 'synthetic-recovery-flow-123'
const RECOVERY_CODE = '123456'
const ACTIVATION_PASSWORD = 'Synthetic-activation-password-6127'
const REPLACEMENT_PASSWORD = 'Synthetic-activation-password-7182'
const CLEANUP_RETRY_PASSWORD = 'Synthetic-activation-password-cleanup-4412'

beforeEach(() => {
  stubOryEnv()
  resetOryMocks()
})

afterEach(() => {
  cleanupOry()
  window.history.replaceState(null, '', '/')
})

async function redeemCode(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText(/recovery code/i), RECOVERY_CODE)
  await user.click(screen.getByRole('button', { name: /continue/i }))
  return screen.findByLabelText(/^password$/i)
}

async function setPassword(user: ReturnType<typeof userEvent.setup>, password: string) {
  await user.type(await screen.findByLabelText(/^password$/i), password)
  await user.click(screen.getByRole('button', { name: /set password/i }))
}

describe('Ory invite activation', () => {
  it('sets a password once, ends the temporary session, clears the original selection and returns to sign in', async () => {
    setSelectedOrganization('org-original')
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
    await redeemCode(view.user)
    await setPassword(view.user, ACTIVATION_PASSWORD)

    expect(await screen.findByRole('button', { name: /^sign in$/i })).toBeInTheDocument()
    expect(getSelectedOrganization()).toBeNull()
    expect(getOryMockCounts()).toMatchObject({
      recoverySubmissions: 1,
      passwordSubmissions: 1,
      logoutFlowCreations: 1,
      logoutCompletions: 1,
    })
  })

  it('keeps a replacement session and its selection, and never starts logout for it', async () => {
    setSelectedOrganization('org-original')
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
    await redeemCode(view.user)
    await setPassword(view.user, REPLACEMENT_PASSWORD)

    expect(await screen.findByRole('alert')).toHaveTextContent(/sign-in changed during activation/i)
    expect(screen.queryByRole('button', { name: /^sign in$/i })).not.toBeInTheDocument()
    expect(getSelectedOrganization()).toBe('org-original')
    expect(getOryMockCounts()).toMatchObject({
      recoverySubmissions: 1,
      passwordSubmissions: 1,
      logoutFlowCreations: 0,
      logoutCompletions: 0,
    })
  })

  it('retries cleanup without replaying the password write', async () => {
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
    await redeemCode(view.user)
    await setPassword(view.user, CLEANUP_RETRY_PASSWORD)
    const retry = await screen.findByRole('button', { name: /retry cleanup/i })
    expect(getOryMockCounts().passwordSubmissions).toBe(1)

    await view.user.click(retry)

    expect(await screen.findByRole('button', { name: /^sign in$/i })).toBeInTheDocument()
    expect(getOryMockCounts()).toMatchObject({
      passwordSubmissions: 1,
      logoutFlowCreations: 2,
      logoutCompletionRequests: 2,
      logoutCompletions: 1,
    })
  })

  it.each([
    [403, 'security_csrf_violation'],
    [403, 'session_refresh_required'],
    [410, 'self_service_flow_expired'],
  ])('stops offering the password form after a %i %s rejection', async (status, id) => {
    server.use(http.post(SETTINGS_UPDATE, () => HttpResponse.json({ error: { id } }, { status })))
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
    await redeemCode(view.user)
    await setPassword(view.user, ACTIVATION_PASSWORD)

    expect(await screen.findByRole('alert')).toHaveTextContent(/password was not changed/i)
    expect(screen.queryByLabelText(/^password$/i)).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /return to sign in/i })).toBeInTheDocument()
    expect(getOryMockCounts().logoutFlowCreations).toBe(0)
  })

  it('reports an interrupted activation when the reloaded settings flow already succeeded', async () => {
    server.use(
      http.get(SETTINGS_FLOW, () =>
        HttpResponse.json({
          ...fixture.settingsSuccess,
          ui: {
            ...fixture.settingsSuccess.ui,
            action: `${SDK_URL}/self-service/settings?flow=next`,
          },
        })
      )
    )
    renderOryActivation('/settings?flow=synthetic-settings-flow-456')

    expect(await screen.findByRole('alert')).toHaveTextContent(/activation was interrupted/i)
    expect(screen.queryByLabelText(/^password$/i)).not.toBeInTheDocument()
  })

  // Each entry lists the session reads after the password is submitted: the pre-write check,
  // then the cleanup reads in order.
  it.each([
    ['before the cleanup retry', ['same', 'same', 'same', 'same', 'other'], CLEANUP_RETRY_PASSWORD],
    ['between logout creation and completion', ['same', 'same', 'other'], ACTIVATION_PASSWORD],
  ])('leaves a session replaced %s signed in', async (_when, reads, password) => {
    setSelectedOrganization('org-original')
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
    await redeemCode(view.user)
    const ids = reads.map((read) =>
      read === 'other' ? 'synthetic-replacement-session-222' : 'synthetic-recovery-session-111'
    )
    queueOrySessionIds(ids)
    await setPassword(view.user, password)
    if (password === CLEANUP_RETRY_PASSWORD) {
      await view.user.click(await screen.findByRole('button', { name: /retry cleanup/i }))
    }

    expect(await screen.findByRole('alert')).toHaveTextContent(/sign-in changed during activation/i)
    expect(getSelectedOrganization()).toBe('org-original')
    expect(getOryMockCounts()).toMatchObject({
      passwordSubmissions: 1,
      logoutFlowCreations: 1,
      logoutCompletions: 0,
    })
  })

  it('drops a late flow response after the screen leaves even when the query stays cached', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { gcTime: 60_000, retry: false } },
    })
    let started = false
    server.use(
      http.get(RECOVERY_FLOW, async () => {
        started = true
        await delay(40)
        return HttpResponse.json({ id: 'synthetic-delayed-recovery-flow' })
      })
    )
    const view = renderOryActivation('/recovery?flow=synthetic-delayed-recovery-flow', queryClient)
    await waitFor(() => expect(started).toBe(true))
    view.unmount()
    await act(async () => new Promise((resolve) => setTimeout(resolve, 60)))

    expect(
      queryClient.getQueryData(['ory-activation', 'recovery', 'synthetic-delayed-recovery-flow'])
    ).toBeUndefined()
    queryClient.clear()
  })
})
