import { HttpResponse } from 'msw'
import fixture from '@/mocks/fixtures/ory.json'

export type JsonRecord = Record<string, unknown>
export interface MockNode {
  type: string
  group: string
  attributes: JsonRecord
  messages: Array<{ id: number; text: string; type: string }> | null
  meta: JsonRecord
}
export interface MockFlow {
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
export const scenario = fixture.testScenario as typeof fixture.testScenario & {
  longLabels: Record<string, string>
}
export function makeSession(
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
type MockSession = ReturnType<typeof makeSession>

/** Kratos keeps a recovery session across a page load, so the mock does too. */
const STORED_SESSION = 'ory-mock-recovery-session'

function storedSession(): MockSession | null {
  const value = globalThis.sessionStorage?.getItem(STORED_SESSION)
  return value ? (JSON.parse(value) as MockSession) : null
}

function initialState() {
  return {
    currentUser: null as MockSession | null,
    failNextSessionCheck: false,
    /** Session checks still answered before one fails; null when none will. */
    sessionChecksBeforeFailure: null as number | null,
    recoveryLoadFailed: false,
    failNextSettingsRead: false,
    omitSettingsCsrf: false,
    failNextSettingsFlowCreation: null as number | 'network' | null,
    holdNextSessionCheck: false,
    sessionSequence: [] as Array<MockSession | null | number>,
    recoverySubmissions: 0,
    passwordSubmissions: 0,
    settingsFlowCreations: 0,
    passwordSaved: false,
    logoutFlowCreations: 0,
    logoutCompletions: 0,
    logoutCompletionRequests: 0,
    logoutSessionId: null as string | null,
    failNextLogoutCompletion: false,
    initialSessionFailureConsumed: false,
  }
}

export const oryMockState = initialState()

export function setMockSession(session: MockSession | null): void {
  oryMockState.currentUser = session
  const recovery = session?.authentication_methods.some(({ method }) =>
    method.endsWith('_recovery')
  )
  if (session && recovery) {
    globalThis.sessionStorage?.setItem(STORED_SESSION, JSON.stringify(session))
  } else {
    globalThis.sessionStorage?.removeItem(STORED_SESSION)
  }
}

export function setMockPasswordSaved(): void {
  oryMockState.passwordSaved = true
  globalThis.sessionStorage?.setItem(`${STORED_SESSION}:saved`, 'true')
}

export function restoreMockRecoverySession(): void {
  oryMockState.currentUser ??= storedSession()
  oryMockState.passwordSaved ||=
    globalThis.sessionStorage?.getItem(`${STORED_SESSION}:saved`) === 'true'
}

export function parseObject(value: unknown): JsonRecord | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : null
}
export async function requestObject(request: Request): Promise<JsonRecord | null> {
  try {
    return parseObject(await request.json())
  } catch {
    return null
  }
}
export function queueOrySessionIds(sessionIds: Array<string | null>): void {
  oryMockState.sessionSequence = sessionIds.map((id) =>
    id === null
      ? null
      : makeSession('invitee@example.test', id, 'synthetic-identity-789', 'code_recovery')
  )
}
/** Settings reads omit the CSRF node until the mocks are reset. */
export function omitOrySettingsCsrf(): void {
  oryMockState.omitSettingsCsrf = true
}
export function getOryMockCounts() {
  return {
    recoverySubmissions: oryMockState.recoverySubmissions,
    passwordSubmissions: oryMockState.passwordSubmissions,
    settingsFlowCreations: oryMockState.settingsFlowCreations,
    logoutFlowCreations: oryMockState.logoutFlowCreations,
    logoutCompletionRequests: oryMockState.logoutCompletionRequests,
    logoutCompletions: oryMockState.logoutCompletions,
  }
}
export function resetOryMocks(): void {
  setMockSession(null)
  globalThis.sessionStorage?.removeItem(`${STORED_SESSION}:saved`)
  Object.assign(oryMockState, initialState())
}
export function bodyError(): Response {
  return HttpResponse.json(
    { error: { id: 'invalid_request', message: 'The request could not be processed.' } },
    { status: 400 }
  )
}
