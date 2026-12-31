import { delay, HttpResponse, http } from 'msw'
import { getOryConfig } from '@/auth/oryConfig'
import fixture from '@/mocks/fixtures/ory.json'
import { oryActivationHandlers } from './oryActivation'
import {
  bodyError,
  type JsonRecord,
  type MockFlow,
  makeSession,
  parseObject,
  requestObject,
  restoreMockRecoverySession,
  scenario,
  setMockSession,
  oryMockState as state,
} from './oryState'
import { apiUrl } from './utils'

export {
  getOryMockCounts,
  omitOrySettingsCsrf,
  queueOrySessionIds,
  resetOryMocks,
} from './oryState'

type OryMode = 'login' | 'registration'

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
  state.holdNextSessionCheck = id === scenario.sessionCheckingFlowId
  return HttpResponse.json(fixture.sessionAlreadyAvailable, { status: 400 })
}
function emailFromBody(mode: OryMode, body: JsonRecord): string | null {
  if (mode === 'login') return typeof body.identifier === 'string' ? body.identifier : null
  const traits = parseObject(body.traits)
  return traits && typeof traits.email === 'string' ? traits.email : null
}
function currentSessionResponse(): Response {
  const queued = state.sessionSequence.shift()
  if (typeof queued === 'number') return new HttpResponse(null, { status: queued })
  if (queued !== undefined) setMockSession(queued)
  else restoreMockRecoverySession()
  return state.currentUser
    ? HttpResponse.json(state.currentUser)
    : new HttpResponse(null, { status: 401 })
}
function browserFlowHandlers(mode: OryMode, csrf: string) {
  const path = `/__ory/self-service/${mode}`
  return [
    http.get(apiUrl(`${path}/browser`), () => {
      if (!navigator.onLine) return HttpResponse.error()
      return state.currentUser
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
      !state.initialSessionFailureConsumed
    ) {
      state.initialSessionFailureConsumed = true
      return new HttpResponse(null, { status: 500 })
    }
    if (state.holdNextSessionCheck) await delay('infinite')
    if (state.sessionChecksBeforeFailure !== null && state.sessionChecksBeforeFailure-- === 0) {
      state.sessionChecksBeforeFailure = null
      return new HttpResponse(null, { status: 500 })
    }
    if (state.failNextSessionCheck) {
      state.failNextSessionCheck = false
      return new HttpResponse(null, { status: 500 })
    }
    return currentSessionResponse()
  }),
  ...browserFlowHandlers('login', scenario.loginCsrf),
  ...browserFlowHandlers('registration', scenario.registrationCsrf),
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
      state.failNextSessionCheck = email === scenario.unverifiedEmail
      return HttpResponse.json(rejectedLoginFlow(email), { status: 400 })
    }
    if (email === scenario.serverErrorEmail) return new HttpResponse(null, { status: 500 })
    setMockSession(makeSession(email))
    state.failNextSessionCheck = email === scenario.unverifiedEmail
    return HttpResponse.json(state.currentUser)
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
  ...oryActivationHandlers,
]
