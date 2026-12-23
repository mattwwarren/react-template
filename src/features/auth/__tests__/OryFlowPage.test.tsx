import { waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { StrictMode } from 'react'
import { Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import observedFlows from '@/mocks/fixtures/ory.json'
import { apiUrl } from '@/mocks/handlers/utils'
import { server } from '@/test/setup'
import { renderWithProviders } from '@/test/utils'
import { OryFlowPage } from '../OryFlowPage'

const LOGIN_BROWSER = apiUrl('/__ory/self-service/login/browser')
const LOGIN_FLOWS = apiUrl('/__ory/self-service/login/flows')
const LOGIN_UPDATE = apiUrl('/__ory/self-service/login')
const REGISTRATION_BROWSER = apiUrl('/__ory/self-service/registration/browser')
const REGISTRATION_UPDATE = apiUrl('/__ory/self-service/registration')
const WHOAMI = apiUrl('/__ory/sessions/whoami')

function browserFlow(mode: 'login' | 'registration', csrfToken: string) {
  const flow = structuredClone(observedFlows[mode])
  const methodNode = flow.ui.nodes.find(
    (node) => node.type === 'input' && node.attributes.name === 'csrf_token'
  )
  if (methodNode?.type === 'input') methodNode.attributes.value = csrfToken
  flow.ui.action = `${import.meta.env.VITE_ORY_SDK_URL}/self-service/${mode}?flow=${flow.id}`
  return flow
}

function sessionResponse() {
  return HttpResponse.json({
    identity: {
      id: 'ory-user',
      traits: { email: 'person@example.test', name: { first: 'Pat', last: 'Lee' } },
    },
  })
}

beforeEach(() => {
  vi.stubEnv('VITE_AUTH_PROVIDER', 'ory')
  vi.stubEnv('VITE_ORY_HOSTED_UI', 'false')
  vi.stubEnv('VITE_ORY_SDK_URL', 'http://localhost:3000/api/__ory')
})

afterEach(() => {
  server.resetHandlers()
  vi.unstubAllEnvs()
})

describe('OryFlowPage', () => {
  it('renders flow nodes and keeps non-secret controls after a 400 before verifying login', async () => {
    let updateCount = 0
    let sessionActive = false
    server.use(
      http.get(LOGIN_BROWSER, () => HttpResponse.json(browserFlow('login', 'initial-csrf'))),
      http.post(LOGIN_UPDATE, async ({ request }) => {
        updateCount += 1
        const body = (await request.json()) as Record<string, unknown>
        expect(body.csrf_token).toBe(updateCount === 1 ? 'initial-csrf' : 'replacement-csrf')
        if (updateCount === 1) {
          const validation = browserFlow('login', 'replacement-csrf')
          validation.ui.nodes.push({
            type: 'text',
            group: 'default',
            attributes: { text: 'The email or password is incorrect.' },
            messages: [],
            meta: {},
          })
          return HttpResponse.json(validation, { status: 400 })
        }
        sessionActive = true
        return HttpResponse.json({ identity: { id: 'ory-user' } })
      }),
      http.get(WHOAMI, () =>
        sessionActive ? sessionResponse() : HttpResponse.json({}, { status: 401 })
      )
    )

    const user = (await import('@testing-library/user-event')).default.setup()
    const view = renderWithProviders(
      <StrictMode>
        <Routes>
          <Route path="/login" element={<OryFlowPage mode="login" />} />
          <Route path="/users" element={<h1>Users</h1>} />
        </Routes>
      </StrictMode>,
      {
        withAuth: false,
        routerProps: {
          initialEntries: [{ pathname: '/login', state: { from: { pathname: '/users' } } }],
        },
      }
    )

    await user.type(await view.findByLabelText(/e-mail/i), 'person@example.test')
    await user.type(await view.findByLabelText(/password/i), 'synthetic-password')
    await user.click(await view.findByRole('button', { name: /sign in/i }))
    expect(await view.findByText(/email or password is incorrect/i)).toBeTruthy()
    expect(view.getByLabelText(/e-mail/i)).toHaveValue('person@example.test')
    await waitFor(() => expect(view.getByLabelText(/password/i)).not.toBeDisabled())

    await user.clear(view.getByLabelText(/password/i))
    await user.type(view.getByLabelText(/password/i), 'synthetic-password')
    expect(view.getByLabelText(/password/i)).toHaveValue('synthetic-password')
    await user.click(view.getByRole('button', { name: /sign in/i }))
    await waitFor(() => expect(updateCount).toBe(2))
    expect(await view.findByRole('heading', { name: 'Users' })).toBeTruthy()
    view.unmount()
  })

  it('resumes a flow from its URL and offers a restart after expiry', async () => {
    let createCount = 0
    server.use(
      http.get(LOGIN_FLOWS, ({ request }) => {
        const flow = new URL(request.url).searchParams.get('id')
        expect(flow).toBe('ory-expired-flow')
        return HttpResponse.json(
          { error: { id: 'self_service_flow_expired', message: 'The flow has expired.' } },
          { status: 410 }
        )
      }),
      http.get(LOGIN_BROWSER, () => {
        createCount += 1
        return HttpResponse.json(browserFlow('login', 'fresh-csrf'))
      })
    )

    const view = renderWithProviders(
      <Routes>
        <Route path="/login" element={<OryFlowPage mode="login" />} />
      </Routes>,
      { withAuth: false, routerProps: { initialEntries: ['/login?flow=ory-expired-flow'] } }
    )

    expect(await view.findByRole('alert')).toHaveTextContent(/expired/i)
    await (await import('@testing-library/user-event')).default
      .setup()
      .click(view.getByRole('button', { name: /start a new sign in/i }))
    expect(await view.findByLabelText(/e-mail/i)).toBeTruthy()
    expect(createCount).toBe(1)
    view.unmount()
  })

  it('blocks registration resubmission after an interrupted request and offers sign-in recovery', async () => {
    server.use(
      http.get(REGISTRATION_BROWSER, () =>
        HttpResponse.json(browserFlow('registration', 'registration-csrf'))
      ),
      http.post(REGISTRATION_UPDATE, () => HttpResponse.error()),
      http.get(WHOAMI, () => HttpResponse.json({}, { status: 401 }))
    )

    const user = (await import('@testing-library/user-event')).default.setup()
    const view = renderWithProviders(
      <Routes>
        <Route path="/registration" element={<OryFlowPage mode="registration" />} />
      </Routes>,
      { withAuth: false, routerProps: { initialEntries: ['/registration'] } }
    )

    await user.type(await view.findByLabelText(/e-mail/i), 'person@example.test')
    await user.type(view.getByLabelText(/password/i), 'synthetic-registration-password')
    await user.click(view.getByRole('button', { name: /create account/i }))
    expect(await view.findByRole('alert')).toHaveTextContent(/could not confirm account creation/i)
    expect(view.getByRole('link', { name: /sign in to check/i })).toBeTruthy()
    expect(view.queryByRole('button', { name: /create account/i })).toBeNull()
    view.unmount()
  })
})
