import { delay, HttpResponse, http } from 'msw'
import { getOryConfig } from '@/auth/oryConfig'
import fixture from '@/mocks/fixtures/ory.json'
import {
  bodyError,
  type MockFlow,
  makeSession,
  requestObject,
  restoreMockRecoverySession,
  scenario,
  setMockPasswordSaved,
  setMockSession,
  oryMockState as state,
} from './oryState'
import { apiUrl } from './utils'

const SESSION_READ_FAILURE_CODE = '000001'
const REPLACEMENT_FLOW_CREATE_FAILURE_PASSWORD = 'synthetic-activation-password-csrf-create-failure'

function activationFlow(operation: 'recovery' | 'settings', success = false): MockFlow {
  const value = structuredClone(
    operation === 'recovery'
      ? success
        ? fixture.recoveryCodeRejected
        : fixture.recoveryCode
      : success
        ? fixture.settingsSuccess
        : fixture.settings
  ) as unknown as MockFlow
  const base = getOryConfig().sdkUrl.replace(/\/+$/, '')
  const actionId =
    operation === 'settings' && success ? 'synthetic-settings-success-next' : value.id
  value.ui.action = `${base}/self-service/${operation}?flow=${encodeURIComponent(actionId)}`
  if (operation === 'settings' && state.currentUser) {
    const settings = value as MockFlow & { identity: { id: string; traits: { email: string } } }
    settings.identity = {
      id: state.currentUser.identity.id,
      traits: { email: state.currentUser.identity.traits.email },
    }
    const csrf = value.ui.nodes.find((node) => node.attributes.name === 'csrf_token')
    if (csrf) csrf.attributes.value = scenario.settingsCsrf
  }
  return value
}
function rename(flow: MockFlow, id: string): void {
  flow.ui.action = flow.ui.action.replace(encodeURIComponent(flow.id), encodeURIComponent(id))
  flow.id = id
}
function usedRecoveryFlow(): MockFlow {
  const value = activationFlow('recovery')
  value.state = 'choose_method'
  value.ui.messages = [
    { id: 4000001, text: 'The code was already used. Please request another code.', type: 'error' },
  ]
  value.ui.nodes = structuredClone(fixture.recoveryUsedNodes) as unknown as MockFlow['ui']['nodes']
  return value
}
/** Writes that do not land, chosen by the password typed. */
function refusedWrite(password: unknown): Response | null {
  if (password === scenario.lostWritePassword) return HttpResponse.error()
  if (password === REPLACEMENT_FLOW_CREATE_FAILURE_PASSWORD) {
    state.failNextSettingsFlowCreation = 503
    return HttpResponse.json({ error: { id: 'security_csrf_violation' } }, { status: 403 })
  }
  if (password === scenario.csrfRotatedPassword)
    return HttpResponse.json({ error: { id: 'security_csrf_violation' } }, { status: 403 })
  if (password !== scenario.deadWritePassword && password !== scenario.deadUncheckedPassword)
    return null
  // Lets the check right after the write pass, so the one that fails is the exit's.
  if (password === scenario.deadUncheckedPassword) state.sessionChecksBeforeFailure = 1
  return HttpResponse.json({ error: { id: 'self_service_flow_expired' } }, { status: 410 })
}
export const oryActivationHandlers = [
  http.get(apiUrl('/__ory/self-service/recovery/flows'), ({ request }) => {
    const id = new URL(request.url).searchParams.get('id')
    if (id === 'synthetic-delayed-recovery-flow') {
      return delay(50).then(() => HttpResponse.json(activationFlow('recovery')))
    }
    if (id === scenario.flakyRecoveryFlowId) {
      if (state.recoveryLoadFailed) return HttpResponse.json(activationFlow('recovery'))
      state.recoveryLoadFailed = true
      return new HttpResponse(null, { status: 500 })
    }
    if (id !== fixture.recoveryCode.id) {
      return HttpResponse.json({ error: { id: 'self_service_flow_expired' } }, { status: 410 })
    }
    return HttpResponse.json(activationFlow('recovery'))
  }),
  http.get(apiUrl('/__ory/self-service/recovery'), ({ request }) => {
    const params = new URL(request.url).searchParams
    if (params.get('token') !== scenario.recoveryLink) {
      return HttpResponse.redirect(`${window.location.origin}/recovery?flow=ory-expired-flow`, 303)
    }
    setMockSession(
      makeSession(
        'invitee@example.test',
        'synthetic-link-session-333',
        'synthetic-identity-789',
        'link_recovery'
      )
    )
    return HttpResponse.redirect(
      `${window.location.origin}/settings?flow=${fixture.settings.id}`,
      303
    )
  }),
  http.get(apiUrl('/__ory/self-service/settings/flows'), ({ request }) => {
    restoreMockRecoverySession()
    const id = new URL(request.url).searchParams.get('id')
    if (!state.currentUser)
      return HttpResponse.json({ error: { id: 'session_inactive' } }, { status: 401 })
    if (state.failNextSettingsRead) {
      state.failNextSettingsRead = false
      return HttpResponse.error()
    }
    if (id !== fixture.settings.id && id !== scenario.restartedSettingsId) {
      return HttpResponse.json({ error: { id: 'self_service_flow_expired' } }, { status: 410 })
    }
    const flow = activationFlow('settings', state.passwordSaved)
    if (!state.passwordSaved && id === scenario.restartedSettingsId) rename(flow, id)
    if (state.omitSettingsCsrf) {
      flow.ui.nodes = flow.ui.nodes.filter((node) => node.attributes.name !== 'csrf_token')
    }
    return HttpResponse.json(flow)
  }),
  http.get(apiUrl('/__ory/self-service/settings/browser'), () => {
    if (!state.currentUser)
      return HttpResponse.json({ error: { id: 'session_inactive' } }, { status: 401 })
    state.settingsFlowCreations += 1
    const creationFailure = state.failNextSettingsFlowCreation
    state.failNextSettingsFlowCreation = null
    if (creationFailure === 'network') return HttpResponse.error()
    if (creationFailure !== null) return new HttpResponse(null, { status: creationFailure })
    const flow = activationFlow('settings')
    rename(flow, scenario.restartedSettingsId)
    return HttpResponse.json(flow)
  }),
  http.get(apiUrl('/__ory/self-service/logout/browser'), () => {
    if (!state.currentUser)
      return HttpResponse.json({ error: { id: 'session_inactive' } }, { status: 401 })
    state.logoutFlowCreations += 1
    state.logoutSessionId = state.currentUser.id
    return HttpResponse.json({ logout_token: scenario.logoutToken, logout_url: '/logout' })
  }),
  http.get(apiUrl('/__ory/self-service/logout'), ({ request }) => {
    state.logoutCompletionRequests += 1
    if (state.failNextLogoutCompletion) {
      state.failNextLogoutCompletion = false
      return new HttpResponse(null, { status: 500 })
    }
    const token = new URL(request.url).searchParams.get('token')
    if (!state.currentUser)
      return HttpResponse.json({ error: { id: 'session_inactive' } }, { status: 401 })
    if (token !== scenario.logoutToken || state.currentUser.id !== state.logoutSessionId) {
      return HttpResponse.json(
        { error: { reason: 'Logout token does not match this session.' } },
        { status: 403 }
      )
    }
    state.logoutCompletions += 1
    setMockSession(null)
    return new HttpResponse(null, { status: 204 })
  }),
  http.post(apiUrl('/__ory/self-service/recovery'), async ({ request }) => {
    state.recoverySubmissions += 1
    const flowId = new URL(request.url).searchParams.get('flow')
    const body = await requestObject(request)
    if (
      flowId !== fixture.recoveryCode.id ||
      !body ||
      body.method !== 'code' ||
      typeof body.code !== 'string'
    ) {
      return bodyError()
    }
    if (body.code === SESSION_READ_FAILURE_CODE) {
      state.failNextSessionCheck = true
      // Also fails the first sign-out offered beside the failed load.
      state.failNextLogoutCompletion = true
    }
    if (body.code === scenario.usedRecoveryCode) return HttpResponse.json(usedRecoveryFlow())
    if (body.code !== scenario.recoveryCode && body.code !== SESSION_READ_FAILURE_CODE)
      return HttpResponse.json(activationFlow('recovery', true))
    setMockSession(
      makeSession(
        'invitee@example.test',
        'synthetic-recovery-session-111',
        'synthetic-identity-789',
        'code_recovery'
      )
    )
    return HttpResponse.json(
      {
        error: {
          id: 'browser_location_change_required',
          code: 422,
          status: 'Unprocessable Entity',
        },
        redirect_browser_to: `${window.location.origin}/settings?flow=${fixture.settings.id}`,
      },
      { status: 422 }
    )
  }),
  http.post(apiUrl('/__ory/self-service/settings'), async ({ request }) => {
    state.passwordSubmissions += 1
    const flowId = new URL(request.url).searchParams.get('flow')
    const body = await requestObject(request)
    if (!state.currentUser)
      return HttpResponse.json({ error: { id: 'session_inactive' } }, { status: 401 })
    if (
      (flowId !== fixture.settings.id && flowId !== scenario.restartedSettingsId) ||
      !body ||
      body.method !== 'password' ||
      body.csrf_token !== scenario.settingsCsrf
    ) {
      return bodyError()
    }
    if (body.password === 'synthetic-rejected-password') {
      const rejected = activationFlow('settings')
      rejected.ui.messages = [{ id: 4000001, text: 'Use a stronger password.', type: 'error' }]
      return HttpResponse.json(rejected, { status: 400 })
    }
    // The write lands, but its answer and the read after it are lost, and the first sign-out fails.
    if (body.password === scenario.landedLostPassword) {
      setMockPasswordSaved()
      state.failNextSettingsRead = true
      state.failNextLogoutCompletion = true
      return HttpResponse.error()
    }
    const refused = refusedWrite(body.password)
    if (refused) return refused
    if (body.password === scenario.replacementPassword) {
      setMockSession(
        makeSession(
          'invitee@example.test',
          'synthetic-replacement-session-222',
          'synthetic-identity-789',
          'password'
        )
      )
    }
    if (body.password === scenario.cleanupRetryPassword) state.failNextLogoutCompletion = true
    setMockPasswordSaved()
    return HttpResponse.json(activationFlow('settings', true))
  }),
]
