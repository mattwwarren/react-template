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
  ui: {
    action: string
    nodes: MockNode[]
    messages?: Array<{ id: number; text: string; type: string }>
  }
}
interface MockSession {
  identity: { id: string; traits: { email: string; name: { first: string; last: string } } }
}

const LOGIN_CSRF = 'synthetic-login-csrf-initial-11'
const LOGIN_CSRF_REFRESHED = 'synthetic-login-csrf-replacement-22'
const REGISTRATION_CSRF = 'synthetic-registration-csrf-initial-33'
const REGISTRATION_CSRF_REFRESHED = 'synthetic-registration-csrf-replacement-44'

// Explicit synthetic inputs that make the mock reject; everything else succeeds.
const WRONG_PASSWORD = 'wrong-password'
const TAKEN_EMAIL = 'taken@example.test'
const INTERRUPTED_EMAIL = 'ambiguous.person@example.test'
const SERVER_ERROR_EMAIL = 'server-error@example.test'
// Signs in, or is rejected for the wrong password; the session check that follows fails once.
const UNVERIFIED_EMAIL = 'unverified.person@example.test'
// A registration flow with text long enough to test wrapping.
const LONG_FLOW_ID = 'ory-long-flow'
const UNBROKEN_TEXT = `unbroken-${'validation'.repeat(12)}`
// Kratos refuses these flows for an existing session that whoami then does not find.
const SESSION_EXISTS_FLOW_ID = 'ory-existing-session-flow'
// The same, and the session check that follows never answers, so it can be inspected.
const SESSION_CHECKING_FLOW_ID = 'ory-existing-session-checking-flow'
const LONG_LABELS: Record<string, string> = {
  'traits.email': 'Work electronic mail address issued by your organisation or its identity team',
  password: 'Passphrase that you have not used for any other service, account or device',
  method: 'Create the account and continue to the organisation workspace selection',
}

let currentUser: MockSession | null = null
let failNextSessionCheck = false
let holdNextSessionCheck = false

function refreshedCsrf(mode: OryMode): string {
  return mode === 'login' ? LOGIN_CSRF_REFRESHED : REGISTRATION_CSRF_REFRESHED
}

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
  const flow = browserFlow(mode, refreshedCsrf(mode))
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
  const flow = browserFlow('registration', REGISTRATION_CSRF)
  const message = { id: 1, text: UNBROKEN_TEXT, type: 'error' }
  flow.ui.messages = [message]
  for (const node of flow.ui.nodes) {
    const name = String(node.attributes.name)
    const text = LONG_LABELS[name]
    if (text) node.meta = { label: { id: 2, text, type: 'info' } }
    if (name === 'traits.email') node.messages = [message]
  }
  return flow
}

function refusedForSession(id: string | null): Response | null {
  if (id !== SESSION_EXISTS_FLOW_ID && id !== SESSION_CHECKING_FLOW_ID) return null
  holdNextSessionCheck = id === SESSION_CHECKING_FLOW_ID
  return HttpResponse.json(fixture.sessionAlreadyAvailable, { status: 400 })
}

function parseObject(value: unknown): JsonRecord | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : null
}

function emailFromBody(mode: OryMode, body: JsonRecord): string | null {
  if (mode === 'login') return typeof body.identifier === 'string' ? body.identifier : null
  const traits = parseObject(body.traits)
  return traits && typeof traits.email === 'string' ? traits.email : null
}

function makeSession(email: string): MockSession {
  const first = email.split('@')[0] || 'User'
  return {
    identity: {
      id: 'ory-mock-user',
      traits: { email, name: { first, last: 'User' } },
    },
  }
}

function bodyError(): Response {
  return HttpResponse.json(
    { error: { id: 'invalid_request', message: 'The request could not be processed.' } },
    { status: 400 }
  )
}

/** Kratos refuses a new browser flow while a session cookie is valid. */
function createFlow(mode: OryMode, csrf: string): Response {
  return currentUser
    ? HttpResponse.json(fixture.sessionAlreadyAvailable, { status: 400 })
    : HttpResponse.json(browserFlow(mode, csrf))
}

export const oryHandlers = [
  http.get(apiUrl('/__ory/sessions/whoami'), async () => {
    if (holdNextSessionCheck) await delay('infinite')
    if (failNextSessionCheck) {
      failNextSessionCheck = false
      return new HttpResponse(null, { status: 500 })
    }
    return currentUser ? HttpResponse.json(currentUser) : new HttpResponse(null, { status: 401 })
  }),

  http.get(apiUrl('/__ory/self-service/login/browser'), () => {
    // The worker answers even with the network off, so the mock fails as a real server would.
    if (!navigator.onLine) return HttpResponse.error()
    return createFlow('login', LOGIN_CSRF)
  }),
  http.get(apiUrl('/__ory/self-service/registration/browser'), () => {
    // The worker answers even with the network off, so the mock fails as a real server would.
    if (!navigator.onLine) return HttpResponse.error()
    return createFlow('registration', REGISTRATION_CSRF)
  }),
  http.get(apiUrl('/__ory/self-service/login/flows'), async ({ request }) => {
    const id = new URL(request.url).searchParams.get('id')
    // Never answers, so the loading state can be inspected.
    if (id === 'ory-slow-flow') await delay('infinite')
    const refusal = refusedForSession(id)
    if (refusal) return refusal
    if (id === 'ory-expired-flow') {
      return HttpResponse.json(
        { error: { id: 'self_service_flow_expired', message: 'The flow has expired.' } },
        { status: 410 }
      )
    }
    return HttpResponse.json(browserFlow('login', LOGIN_CSRF))
  }),
  http.get(apiUrl('/__ory/self-service/registration/flows'), async ({ request }) => {
    const id = new URL(request.url).searchParams.get('id')
    // Never answers, so the loading state can be inspected.
    if (id === 'ory-slow-flow') await delay('infinite')
    const refusal = refusedForSession(id)
    if (refusal) return refusal
    if (id === 'ory-expired-flow') {
      return HttpResponse.json(
        { error: { id: 'self_service_flow_expired', message: 'The flow has expired.' } },
        { status: 410 }
      )
    }
    if (id === LONG_FLOW_ID) return HttpResponse.json(longFlow())
    return HttpResponse.json(browserFlow('registration', REGISTRATION_CSRF))
  }),

  http.post(apiUrl('/__ory/self-service/login'), async ({ request }) => {
    let body: JsonRecord | null
    try {
      body = parseObject(await request.json())
    } catch {
      return bodyError()
    }
    if (!body || (body.csrf_token !== LOGIN_CSRF && body.csrf_token !== LOGIN_CSRF_REFRESHED)) {
      return bodyError()
    }
    const email = emailFromBody('login', body)
    const password = body.password
    if (!email || typeof password !== 'string') return bodyError()
    if (password === WRONG_PASSWORD) {
      failNextSessionCheck = email === UNVERIFIED_EMAIL
      return HttpResponse.json(rejectedLoginFlow(email), { status: 400 })
    }
    if (email === SERVER_ERROR_EMAIL) return new HttpResponse(null, { status: 500 })
    currentUser = makeSession(email)
    failNextSessionCheck = email === UNVERIFIED_EMAIL
    return HttpResponse.json(currentUser)
  }),
  http.post(apiUrl('/__ory/self-service/registration'), async ({ request }) => {
    let body: JsonRecord | null
    try {
      body = parseObject(await request.json())
    } catch {
      return bodyError()
    }
    if (
      !body ||
      (body.csrf_token !== REGISTRATION_CSRF && body.csrf_token !== REGISTRATION_CSRF_REFRESHED)
    ) {
      return bodyError()
    }
    const email = emailFromBody('registration', body)
    const password = body.password
    if (!email || typeof password !== 'string') return bodyError()
    if (email === INTERRUPTED_EMAIL) return HttpResponse.error()
    if (email === TAKEN_EMAIL) {
      return HttpResponse.json(validationFlow('registration'), { status: 400 })
    }
    return HttpResponse.json(makeSession(email))
  }),
]

export function resetOryMocks(): void {
  currentUser = null
  failNextSessionCheck = false
  holdNextSessionCheck = false
}
