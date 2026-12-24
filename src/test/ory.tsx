import type { QueryClient } from '@tanstack/react-query'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { Route, Routes } from 'react-router-dom'
import { vi } from 'vitest'
import { resetOryAuth } from '@/auth/providers/ory'
import { OryActivationPage } from '@/features/auth/OryActivationPage'
import { OryFlowPage } from '@/features/auth/OryFlowPage'
import observedFlows from '@/mocks/fixtures/ory.json'
import { resetOryMocks } from '@/mocks/handlers/ory'
import { apiUrl } from '@/mocks/handlers/utils'
import { server } from '@/test/setup'
import { renderWithProviders } from '@/test/utils'

export const SDK_URL = 'http://localhost:3000/api/__ory'
export const LOGIN_BROWSER = apiUrl('/__ory/self-service/login/browser')
export const LOGIN_FLOWS = apiUrl('/__ory/self-service/login/flows')
export const LOGIN_UPDATE = apiUrl('/__ory/self-service/login')
export const REGISTRATION_BROWSER = apiUrl('/__ory/self-service/registration/browser')
export const REGISTRATION_FLOWS = apiUrl('/__ory/self-service/registration/flows')
export const REGISTRATION_UPDATE = apiUrl('/__ory/self-service/registration')
export const WHOAMI = apiUrl('/__ory/sessions/whoami')
export const RECOVERY_FLOW = apiUrl('/__ory/self-service/recovery/flows')
export const RECOVERY_UPDATE = apiUrl('/__ory/self-service/recovery')
export const SETTINGS_FLOW = apiUrl('/__ory/self-service/settings/flows')
export const SETTINGS_UPDATE = apiUrl('/__ory/self-service/settings')
export const LOGOUT_BROWSER = apiUrl('/__ory/self-service/logout/browser')
export const LOGOUT_UPDATE = apiUrl('/__ory/self-service/logout')

export type Mode = 'login' | 'registration'

export function browserFlow(mode: Mode, csrfToken = `${mode}-csrf`) {
  const flow = structuredClone(observedFlows[mode])
  const csrf = flow.ui.nodes.find(
    (node) => node.type === 'input' && node.attributes.name === 'csrf_token'
  )
  if (csrf?.type === 'input') csrf.attributes.value = csrfToken
  flow.ui.action = `${SDK_URL}/self-service/${mode}?flow=${flow.id}`
  return flow
}

export function sessionResponse() {
  return HttpResponse.json({
    identity: {
      id: 'ory-user',
      traits: { email: 'person@example.test', name: { first: 'Pat', last: 'Lee' } },
    },
  })
}

export function signedOut() {
  return new HttpResponse(null, { status: 401 })
}

/** Default handlers: signed out, and both browser flows can be created. */
export function useSignedOutKratos(): void {
  server.use(
    http.get(WHOAMI, () => signedOut()),
    http.get(LOGIN_BROWSER, () => HttpResponse.json(browserFlow('login'))),
    http.get(REGISTRATION_BROWSER, () => HttpResponse.json(browserFlow('registration')))
  )
}

// The first screen of a test file runs cold (a lazy route under <App />, a first
// request and redirect), which can exceed Testing Library's 1000ms default on a
// loaded host.
export const FIRST_RENDER = { timeout: 4000 }

export function stubOryEnv(): void {
  vi.stubEnv('VITE_AUTH_PROVIDER', 'ory')
  vi.stubEnv('VITE_ORY_HOSTED_UI', 'false')
  vi.stubEnv('VITE_ORY_REGISTRATION_ENABLED', 'true')
  vi.stubEnv('VITE_ORY_SDK_URL', SDK_URL)
}

export function stubOryInviteOnlyEnv(): void {
  stubOryEnv()
  vi.stubEnv('VITE_ORY_REGISTRATION_ENABLED', 'false')
}

export function cleanupOry(): void {
  resetOryAuth()
  resetOryMocks()
  server.resetHandlers()
  vi.unstubAllEnvs()
}

export function renderOryActivation(entry: Entry, queryClient?: QueryClient) {
  const view = renderWithProviders(
    <Routes>
      <Route path="/login" element={<OryFlowPage key="login" mode="login" />} />
      <Route path="/recovery" element={<OryActivationPage operation="recovery" />} />
      <Route path="/settings" element={<OryActivationPage operation="settings" />} />
      <Route path="/" element={<h1>Dashboard</h1>} />
    </Routes>,
    { queryClient, routerProps: { initialEntries: [entry] } }
  )
  return { ...view, user: userEvent.setup() }
}

type Entry = string | { pathname: string; search?: string; state?: unknown }

export function renderOry(entry: Entry) {
  const view = renderWithProviders(
    <Routes>
      <Route path="/login" element={<OryFlowPage key="login" mode="login" />} />
      <Route
        path="/registration"
        element={<OryFlowPage key="registration" mode="registration" />}
      />
      <Route path="/users" element={<h1>Users</h1>} />
      <Route path="/" element={<h1>Home</h1>} />
    </Routes>,
    { routerProps: { initialEntries: [entry] } }
  )
  return { ...view, user: userEvent.setup() }
}

export async function fillCredentials(
  view: ReturnType<typeof renderOry>,
  password = 'synthetic-password'
) {
  await view.user.type(await view.findByLabelText(/e-mail/i), 'person@example.test')
  await view.user.type(view.getByLabelText(/password/i), password)
}
