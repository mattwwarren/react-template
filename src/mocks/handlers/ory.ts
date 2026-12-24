import { delay, HttpResponse, http } from 'msw'
import { getOryConfig } from '@/auth/oryConfig'
import fixture from '@/mocks/fixtures/ory.json'
import { apiUrl } from './utils'

type OryMode = 'login' | 'registration'
type JsonRecord = Record<string, unknown>
interface MockNode {
  type: string
  group: string
  attributes: JsonRecord
  messages: Array<{ id: number; text: string; type: string }> | null
  meta: JsonRecord
}
interface MockFlow {
  id: string
  active?: string
  state?: string | null
  request_url?: string
  identity?: { id: string; traits: { email: string } }
  ui: {
    action: string
    nodes: MockNode[]
    messages?: Array<{ id: number; text: string; type: string }>
  }
}
const scenario = fixture.testScenario as typeof fixture.testScenario & {
  longLabels: Record<string, string>
}
let currentUser: ReturnType<typeof makeSession> | null = null
let failNextSessionCheck = false
let holdNextSessionCheck = false
let sessionSequence: Array<ReturnType<typeof makeSession> | null | number> = []
let recoverySubmissions = 0
let passwordSubmissions = 0
let logoutFlowCreations = 0
let logoutCompletions = 0
let logoutCompletionRequests = 0
let logoutSessionId: string | null = null
let failNextLogoutCompletion = false
let initialSessionFailureConsumed = false

function browserFlow(mode: OryMode, csrf: string) {
  const flow = structuredClone(fixture[mode]) as unknown as MockFlow
  const config = getOryConfig()
  const base = config.sdkUrl.replace(/\/+$/, '')
  const node = flow.ui.nodes.find(
    (candidate) => candidate.type === 'input' && candidate.attributes.name === 'csrf_token'
  )
  if (node?.type === 'input') node.attributes.value = csrf
  flow.ui.action = `${base}/self-service/${mode}?flow=${encodeURIComponent(flow.id)}`
  return flow
}
function validationFlow(mode: OryMode) {
  const flow = browserFlow(
    mode,
    mode === 'login' ? scenario.loginCsrfRefreshed : scenario.registrationCsrfRefreshed
  )
  const { error } = mode === 'login' ? fixture.loginValidation : fixture.registrationValidation
  flow.ui.messages = [error]
  return flow
}
/** Kratos returns the identifier of a rejected login, never the password. */
function rejectedLoginFlow(identifier: string) {
  const flow = validationFlow('login')
  const node = flow.ui.nodes.find((candidate) => candidate.attributes.name === 'identifier')
  if (node) node.attributes.value = identifier
  return flow
}
function longFlow() {
  const flow = browserFlow('registration', scenario.registrationCsrf)
  const message = { id: 1, text: `unbroken-${'validation'.repeat(12)}`, type: 'error' }
  flow.ui.messages = [message]
  for (const node of flow.ui.nodes) {
    const name = String(node.attributes.name)
    const text = scenario.longLabels[name]
    if (text) node.meta = { label: { id: 2, text, type: 'info' } }
    if (name === 'traits.email') node.messages = [message]
  }
  return flow
}
function refusedForSession(id: string | null): Response | null {
  if (id !== scenario.sessionExistsFlowId && id !== scenario.sessionCheckingFlowId) return null
  holdNextSessionCheck = id === scenario.sessionCheckingFlowId
  return HttpResponse.json(fixture.sessionAlreadyAvailable, { status: 400 })
}
function parseObject(value: unknown): JsonRecord | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : null
}
async function requestObject(request: Request): Promise<JsonRecord | null> {
  try {
    return parseObject(await request.json())
  } catch {
    return null
  }
}
function emailFromBody(mode: OryMode, body: JsonRecord): string | null {
  if (mode === 'login') return typeof body.identifier === 'string' ? body.identifier : null
  const traits = parseObject(body.traits)
  return traits && typeof traits.email === 'string' ? traits.email : null
}
function makeSession(
  email: string,
  id = 'ory-mock-session-1',
  identityId = 'ory-mock-user',
  method = 'password'
) {
  const first = email.split('@')[0] || 'User'
  return {
    id,
    active: true,
    authentication_methods: [{ method }],
    identity: {
      id: identityId,
      traits: { email, name: { first, last: 'User' } },
    },
  }
}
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
  if (operation === 'settings' && currentUser) {
    const settings = value as MockFlow & { identity: { id: string; traits: { email: string } } }
    settings.identity = {
      id: currentUser.identity.id,
      traits: { email: currentUser.identity.traits.email },
    }
    const csrf = value.ui.nodes.find((node) => node.attributes.name === 'csrf_token')
    if (csrf) csrf.attributes.value = scenario.settingsCsrf
  }
  return value
}
function currentSessionResponse(): Response {
  const queued = sessionSequence.shift()
  if (typeof queued === 'number') return new HttpResponse(null, { status: queued })
  if (queued !== undefined) currentUser = queued
  return currentUser ? HttpResponse.json(currentUser) : new HttpResponse(null, { status: 401 })
}
export function queueOrySessionIds(sessionIds: Array<string | null>): void {
  sessionSequence = sessionIds.map((id) =>
    id === null
      ? null
      : makeSession('invitee@example.test', id, 'synthetic-identity-789', 'code_recovery')
  )
}
export function getOryMockCounts() {
  return {
    recoverySubmissions,
    passwordSubmissions,
    logoutFlowCreations,
    logoutCompletionRequests,
    logoutCompletions,
  }
}
export function resetOryMocks(): void {
  currentUser = null
  failNextSessionCheck = false
  holdNextSessionCheck = false
  sessionSequence = []
  recoverySubmissions = 0
  passwordSubmissions = 0
  logoutFlowCreations = 0
  logoutCompletions = 0
  logoutCompletionRequests = 0
  logoutSessionId = null
  failNextLogoutCompletion = false
  initialSessionFailureConsumed = false
}
function bodyError(): Response {
  return HttpResponse.json(
    { error: { id: 'invalid_request', message: 'The request could not be processed.' } },
    { status: 400 }
  )
}
function browserFlowHandlers(mode: OryMode, csrf: string) {
  const path = `/__ory/self-service/${mode}`
  return [
    http.get(apiUrl(`${path}/browser`), () => {
      if (!navigator.onLine) return HttpResponse.error()
      return currentUser
        ? HttpResponse.json(fixture.sessionAlreadyAvailable, { status: 400 })
        : HttpResponse.json(browserFlow(mode, csrf))
    }),
    http.get(apiUrl(`${path}/flows`), async ({ request }) => {
      const id = new URL(request.url).searchParams.get('id')
      if (id === 'ory-slow-flow') await delay('infinite')
      const refusal = refusedForSession(id)
      if (refusal) return refusal
      if (id === 'ory-expired-flow') {
        return HttpResponse.json(
          { error: { id: 'self_service_flow_expired', message: 'The flow has expired.' } },
          { status: 410 }
        )
      }
      if (mode === 'registration' && id === scenario.longFlowId)
        return HttpResponse.json(longFlow())
      return HttpResponse.json(browserFlow(mode, csrf))
    }),
  ]
}
export const oryHandlers = [
  http.get(apiUrl('/__ory/sessions/whoami'), async () => {
    if (
      window.location.search.includes('e2e-session-failure=1') &&
      !initialSessionFailureConsumed
    ) {
      initialSessionFailureConsumed = true
      return new HttpResponse(null, { status: 500 })
    }
    if (holdNextSessionCheck) await delay('infinite')
    if (failNextSessionCheck) {
      failNextSessionCheck = false
      return new HttpResponse(null, { status: 500 })
    }
    return currentSessionResponse()
  }),
  ...browserFlowHandlers('login', scenario.loginCsrf),
  ...browserFlowHandlers('registration', scenario.registrationCsrf),
  http.get(apiUrl('/__ory/self-service/recovery/flows'), ({ request }) => {
    const id = new URL(request.url).searchParams.get('id')
    if (id === 'synthetic-delayed-recovery-flow') {
      return delay(50).then(() => HttpResponse.json(activationFlow('recovery')))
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
    currentUser = makeSession(
      'invitee@example.test',
      'synthetic-link-session-333',
      'synthetic-identity-789',
      'link_recovery'
    )
    return HttpResponse.redirect(
      `${window.location.origin}/settings?flow=${fixture.settings.id}`,
      303
    )
  }),
  http.get(apiUrl('/__ory/self-service/settings/flows'), ({ request }) => {
    const id = new URL(request.url).searchParams.get('id')
    if (!currentUser)
      return HttpResponse.json({ error: { id: 'session_inactive' } }, { status: 401 })
    if (id !== fixture.settings.id) {
      return HttpResponse.json({ error: { id: 'self_service_flow_expired' } }, { status: 410 })
    }
    return HttpResponse.json(activationFlow('settings'))
  }),
  http.get(apiUrl('/__ory/self-service/settings/browser'), () => {
    if (!currentUser)
      return HttpResponse.json({ error: { id: 'session_inactive' } }, { status: 401 })
    return HttpResponse.json(activationFlow('settings'))
  }),
  http.get(apiUrl('/__ory/self-service/logout/browser'), () => {
    if (!currentUser)
      return HttpResponse.json({ error: { id: 'session_inactive' } }, { status: 401 })
    logoutFlowCreations += 1
    logoutSessionId = currentUser.id
    return HttpResponse.json({ logout_token: scenario.logoutToken, logout_url: '/logout' })
  }),
  http.get(apiUrl('/__ory/self-service/logout'), ({ request }) => {
    logoutCompletionRequests += 1
    if (failNextLogoutCompletion) {
      failNextLogoutCompletion = false
      return new HttpResponse(null, { status: 500 })
    }
    const token = new URL(request.url).searchParams.get('token')
    if (!currentUser)
      return HttpResponse.json({ error: { id: 'session_inactive' } }, { status: 401 })
    if (token !== scenario.logoutToken || currentUser.id !== logoutSessionId) {
      return HttpResponse.json(
        { error: { reason: 'Logout token does not match this session.' } },
        { status: 403 }
      )
    }
    logoutCompletions += 1
    currentUser = null
    return new HttpResponse(null, { status: 204 })
  }),
  http.post(apiUrl('/__ory/self-service/login'), async ({ request }) => {
    const body = await requestObject(request)
    if (
      !body ||
      (body.csrf_token !== scenario.loginCsrf && body.csrf_token !== scenario.loginCsrfRefreshed)
    ) {
      return bodyError()
    }
    const email = emailFromBody('login', body)
    const password = body.password
    if (!email || typeof password !== 'string') return bodyError()
    if (email === scenario.disabledEmail)
      return HttpResponse.json(fixture.disabledIdentity, { status: 401 })
    if (password === scenario.wrongPassword) {
      failNextSessionCheck = email === scenario.unverifiedEmail
      return HttpResponse.json(rejectedLoginFlow(email), { status: 400 })
    }
    if (email === scenario.serverErrorEmail) return new HttpResponse(null, { status: 500 })
    currentUser = makeSession(email)
    failNextSessionCheck = email === scenario.unverifiedEmail
    return HttpResponse.json(currentUser)
  }),
  http.post(apiUrl('/__ory/self-service/registration'), async ({ request }) => {
    const body = await requestObject(request)
    if (
      !body ||
      (body.csrf_token !== scenario.registrationCsrf &&
        body.csrf_token !== scenario.registrationCsrfRefreshed)
    ) {
      return bodyError()
    }
    const email = emailFromBody('registration', body)
    const password = body.password
    if (!email || typeof password !== 'string') return bodyError()
    if (email === scenario.interruptedEmail) return HttpResponse.error()
    if (email === scenario.takenEmail) {
      return HttpResponse.json(validationFlow('registration'), { status: 400 })
    }
    return HttpResponse.json(makeSession(email))
  }),
  http.post(apiUrl('/__ory/self-service/recovery'), async ({ request }) => {
    recoverySubmissions += 1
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
    if (body.code !== scenario.recoveryCode)
      return HttpResponse.json(activationFlow('recovery', true))
    currentUser = makeSession(
      'invitee@example.test',
      'synthetic-recovery-session-111',
      'synthetic-identity-789',
      'code_recovery'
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
    passwordSubmissions += 1
    const flowId = new URL(request.url).searchParams.get('flow')
    const body = await requestObject(request)
    if (!currentUser)
      return HttpResponse.json({ error: { id: 'session_inactive' } }, { status: 401 })
    if (
      flowId !== fixture.settings.id ||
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
    if (body.password === scenario.replacementPassword) {
      currentUser = makeSession(
        'invitee@example.test',
        'synthetic-replacement-session-222',
        'synthetic-identity-789',
        'password'
      )
    }
    if (body.password === scenario.cleanupRetryPassword) failNextLogoutCompletion = true
    return HttpResponse.json(activationFlow('settings', true))
  }),
]
