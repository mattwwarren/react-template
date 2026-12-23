import { waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { StrictMode } from 'react'
import { Link, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  browserFlow,
  cleanupOry,
  LOGIN_BROWSER,
  LOGIN_FLOWS,
  LOGIN_UPDATE,
  type Mode,
  REGISTRATION_BROWSER,
  REGISTRATION_FLOWS,
  renderOry,
  sessionResponse,
  stubOryEnv,
  useSignedOutKratos,
  WHOAMI,
} from '@/test/ory'
import { server } from '@/test/setup'
import { renderWithProviders } from '@/test/utils'
import { OryFlowPage } from '../OryFlowPage'

beforeEach(() => {
  stubOryEnv()
  useSignedOutKratos()
})

afterEach(cleanupOry)

/** Prints where the redirect landed, so a test can assert the whole destination. */
function Destination(): React.ReactElement {
  const { pathname, search, hash } = useLocation()
  return <output aria-label="destination">{pathname + search + hash}</output>
}

async function destinationOf(view: ReturnType<typeof renderSignedIn>): Promise<string | null> {
  return (await view.findByRole('status', { name: 'destination' })).textContent
}

function renderSignedIn(from: unknown) {
  server.use(http.get(WHOAMI, () => sessionResponse()))
  return renderWithProviders(
    <Routes>
      <Route path="/login" element={<OryFlowPage mode="login" />} />
      <Route path="/users" element={<Destination />} />
      <Route path="*" element={<Destination />} />
    </Routes>,
    { routerProps: { initialEntries: [{ pathname: '/login', state: { from } }] } }
  )
}

describe('OryFlowPage return destination', () => {
  it('returns to the protected path with its query and fragment', async () => {
    const view = renderSignedIn({ pathname: '/users', search: '?page=2', hash: '#top' })

    expect(await destinationOf(view)).toBe('/users?page=2#top')
  })

  it.each([
    ['a protocol-relative path', { pathname: '//evil.example.test' }],
    ['an absolute URL', { pathname: 'https://evil.example.test' }],
    ['a backslash path', { pathname: '/\\evil.example.test' }],
    ['a smuggled query', { pathname: '/users', search: '/elsewhere' }],
    ['a smuggled fragment', { pathname: '/users', hash: '/elsewhere' }],
    ['a non-string path', { pathname: 42 }],
    ['no location', 'users'],
  ])('falls back to home for %s', async (_label, from) => {
    const view = renderSignedIn(from)

    expect(await destinationOf(view)).toBe('/')
  })
})

const RESUME: Record<Mode, { flows: string; browser: string }> = {
  login: { flows: LOGIN_FLOWS, browser: LOGIN_BROWSER },
  registration: { flows: REGISTRATION_FLOWS, browser: REGISTRATION_BROWSER },
}

describe('OryFlowPage flow loading', () => {
  it.each(['login', 'registration'] as const)('resumes a %s flow from ?flow=', async (mode) => {
    const requested: Array<string | null> = []
    let created = 0
    server.use(
      http.get(RESUME[mode].flows, ({ request }) => {
        requested.push(new URL(request.url).searchParams.get('id'))
        return HttpResponse.json(browserFlow(mode))
      }),
      http.get(RESUME[mode].browser, () => {
        created += 1
        return HttpResponse.json(browserFlow(mode))
      })
    )
    const id = browserFlow(mode).id

    const view = renderOry(`/${mode}?flow=${id}`)

    expect(await view.findByLabelText(/e-mail/i)).toBeInTheDocument()
    expect(requested).toEqual([id])
    expect(created).toBe(0)
  })

  it('creates one flow under StrictMode', async () => {
    let created = 0
    server.use(
      http.get(LOGIN_BROWSER, () => {
        created += 1
        return HttpResponse.json(browserFlow('login'))
      })
    )

    const view = renderWithProviders(
      <StrictMode>
        <OryFlowPage mode="login" />
      </StrictMode>
    )

    expect(await view.findByLabelText(/e-mail/i)).toBeInTheDocument()
    expect(created).toBe(1)
  })

  it('keeps the CSRF token when the screen is left and reopened while loading', async () => {
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let created = 0
    const tokens: unknown[] = []
    server.use(
      http.get(LOGIN_BROWSER, async () => {
        created += 1
        await held
        return HttpResponse.json(browserFlow('login', 'held-csrf'))
      }),
      http.post(LOGIN_UPDATE, async ({ request }) => {
        tokens.push(((await request.json()) as { csrf_token?: unknown }).csrf_token)
        return new HttpResponse(null, { status: 500 })
      })
    )
    const view = renderWithProviders(
      <>
        <Link to="/users">Leave</Link>
        <Link to="/login">Come back</Link>
        <Routes>
          <Route path="/login" element={<OryFlowPage mode="login" />} />
          <Route path="/users" element={<h1>Users</h1>} />
        </Routes>
      </>,
      { routerProps: { initialEntries: ['/login'] } }
    )
    const user = userEvent.setup()
    await waitFor(() => expect(created).toBe(1))

    await user.click(view.getByRole('link', { name: 'Leave' }))
    await user.click(view.getByRole('link', { name: 'Come back' }))
    release()
    await user.type(await view.findByLabelText(/e-mail/i), 'person@example.test')
    await user.type(view.getByLabelText(/password/i), 'synthetic-password')
    await user.click(view.getByRole('button', { name: /^sign in$/i }))

    await waitFor(() => expect(tokens).toEqual(['held-csrf']))
    expect(created).toBe(1)
  })

  it.each([
    ['a server error', () => new HttpResponse(null, { status: 500 })],
    [
      'a foreign form action',
      () => {
        const flow = browserFlow('login')
        const action = 'https://attacker.example.test/self-service/login'
        return HttpResponse.json({ ...flow, ui: { ...flow.ui, action } })
      },
    ],
  ])('offers a fresh start after %s', async (_label, response) => {
    let attempts = 0
    server.use(
      http.get(LOGIN_BROWSER, () => {
        attempts += 1
        return attempts === 1 ? response() : HttpResponse.json(browserFlow('login'))
      })
    )
    const view = renderOry('/login')
    expect(await view.findByRole('alert')).toHaveTextContent(/could not be loaded/i)

    await view.user.click(view.getByRole('button', { name: /start a new sign in/i }))

    expect(await view.findByLabelText(/e-mail/i)).toBeInTheDocument()
  })

  it('shows server text nodes with their messages', async () => {
    server.use(
      http.get(LOGIN_BROWSER, () => {
        const flow = browserFlow('login')
        const text = {
          type: 'text',
          group: 'password',
          attributes: { id: 'notice', node_type: 'text', text: { id: 1, text: 'Use work mail.' } },
          messages: [{ id: 2, type: 'info', text: 'Contractors use their own.' }],
          meta: {},
        }
        return HttpResponse.json({ ...flow, ui: { ...flow.ui, nodes: [...flow.ui.nodes, text] } })
      })
    )

    const view = renderOry('/login')

    expect(await view.findByText('Use work mail.')).toBeInTheDocument()
    expect(view.getByText('Contractors use their own.')).toBeInTheDocument()
  })
})
