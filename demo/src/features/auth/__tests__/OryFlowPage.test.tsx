import { act, waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { StrictMode } from 'react'
import { Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import observedFlows from '@/mocks/fixtures/ory.json'
import {
  browserFlow,
  cleanupOry,
  fillCredentials,
  LOGIN_BROWSER,
  LOGIN_FLOWS,
  LOGIN_UPDATE,
  REGISTRATION_BROWSER,
  REGISTRATION_UPDATE,
  renderOry,
  sessionResponse,
  signedOut,
  stubOryEnv,
  WHOAMI,
} from '@/test/ory'
import { server } from '@/test/setup'
import { renderWithProviders } from '@/test/utils'
import { OryFlowPage } from '../OryFlowPage'

beforeEach(stubOryEnv)
afterEach(cleanupOry)

describe('OryFlowPage', () => {
  it('retries an initial session check without submitting credentials', async () => {
    let checks = 0
    let writes = 0
    server.use(
      http.get(WHOAMI, () => {
        checks += 1
        return checks === 1 ? new HttpResponse(null, { status: 500 }) : signedOut()
      }),
      http.post(LOGIN_UPDATE, () => {
        writes += 1
        return HttpResponse.json({})
      })
    )
    const view = renderOry('/login')

    expect(await view.findByRole('alert')).toHaveTextContent(/could not verify your ory session/i)
    expect(checks).toBe(1)
    expect(writes).toBe(0)
    await view.user.click(view.getByRole('button', { name: /retry verification/i }))

    expect(await view.findByLabelText(/e-mail/i)).toBeInTheDocument()
    expect(checks).toBe(2)
    expect(writes).toBe(0)
  })

  it('rechecks after a flow-shaped login 400 before showing its errors', async () => {
    let sessionActive = false
    let sessionChecks = 0
    let releaseSessionCheck = () => {}
    const pendingSessionCheck = new Promise<void>((resolve) => {
      releaseSessionCheck = resolve
    })
    server.use(
      http.get(WHOAMI, async () => {
        sessionChecks += 1
        if (sessionChecks > 1) await pendingSessionCheck
        return sessionActive ? sessionResponse() : HttpResponse.json({}, { status: 401 })
      }),
      http.post(LOGIN_UPDATE, () => {
        sessionActive = true
        const flow = browserFlow('login', 'replacement-csrf')
        return HttpResponse.json(
          {
            ...flow,
            state: 'choose_method',
            ui: {
              ...flow.ui,
              messages: [
                {
                  id: 4000001,
                  type: 'error',
                  text: 'A valid session was detected and thus login is not possible.',
                },
              ],
            },
          },
          { status: 400 }
        )
      })
    )

    const user = (await import('@testing-library/user-event')).default.setup()
    const view = renderWithProviders(
      <Routes>
        <Route path="/login" element={<OryFlowPage mode="login" />} />
        <Route path="/users" element={<h1>Users</h1>} />
      </Routes>,
      {
        routerProps: {
          initialEntries: [{ pathname: '/login', state: { from: { pathname: '/users' } } }],
        },
      }
    )

    await user.type(await view.findByLabelText(/e-mail/i), 'person@example.test')
    await user.type(view.getByLabelText(/password/i), 'synthetic-password')
    await user.click(view.getByRole('button', { name: /sign in/i }))

    await waitFor(() => expect(sessionChecks).toBe(2))
    expect(
      view.queryByText('A valid session was detected and thus login is not possible.')
    ).not.toBeInTheDocument()
    await act(async () => {
      releaseSessionCheck()
    })
    expect(await view.findByRole('heading', { name: 'Users' })).toBeInTheDocument()
    expect(sessionChecks).toBe(2)
    expect(
      view.queryByText('A valid session was detected and thus login is not possible.')
    ).not.toBeInTheDocument()
    view.unmount()
  })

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
          const body = {
            ...validation,
            ui: { ...validation.ui, messages: [observedFlows.loginValidation.error] },
          }
          return HttpResponse.json(body, { status: 400 })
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
        routerProps: {
          initialEntries: [{ pathname: '/login', state: { from: { pathname: '/users' } } }],
        },
      }
    )

    await user.type(await view.findByLabelText(/e-mail/i), 'person@example.test')
    await user.type(await view.findByLabelText(/password/i), 'synthetic-password')
    await user.click(await view.findByRole('button', { name: /sign in/i }))
    expect(await view.findByRole('alert')).toHaveTextContent(/credentials are invalid/i)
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

  it('keeps the rejected flow while its session check is retried', async () => {
    const answers = [signedOut(), new HttpResponse(null, { status: 500 }), signedOut()]
    let writes = 0
    server.use(
      http.get(WHOAMI, () => answers.shift() ?? signedOut()),
      http.get(LOGIN_BROWSER, () => HttpResponse.json(browserFlow('login'))),
      http.post(LOGIN_UPDATE, () => {
        writes += 1
        const flow = browserFlow('login', 'replacement-csrf')
        for (const node of flow.ui.nodes) {
          if (node.type === 'input' && node.attributes.name === 'identifier') {
            node.attributes.value = 'returned@example.test'
          }
        }
        const messages = [observedFlows.loginValidation.error]
        return HttpResponse.json({ ...flow, ui: { ...flow.ui, messages } }, { status: 400 })
      })
    )
    const view = renderOry('/login')
    await fillCredentials(view)

    await view.user.click(view.getByRole('button', { name: /sign in/i }))

    const retry = await view.findByRole('button', { name: /retry verification/i })
    expect(view.queryByText(/credentials are invalid/i)).not.toBeInTheDocument()
    await view.user.click(retry)
    expect(await view.findByRole('alert')).toHaveTextContent(/credentials are invalid/i)
    expect(view.getByRole('alert')).toHaveFocus()
    expect(view.getByLabelText(/e-mail/i)).toHaveValue('returned@example.test')
    expect(view.queryByText(/could not be confirmed/i)).not.toBeInTheDocument()
    expect(writes).toBe(1)
  })

  it('resumes a flow from its URL and offers a restart after expiry', async () => {
    let createCount = 0
    server.use(
      http.get(WHOAMI, () => HttpResponse.json({}, { status: 401 })),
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
      { routerProps: { initialEntries: ['/login?flow=ory-expired-flow'] } }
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
      { routerProps: { initialEntries: ['/registration'] } }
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
