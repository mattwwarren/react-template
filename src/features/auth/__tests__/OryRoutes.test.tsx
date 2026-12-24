import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/App'
import {
  cleanupOry,
  REGISTRATION_BROWSER,
  REGISTRATION_UPDATE,
  stubOryEnv,
  useSignedOutKratos,
} from '@/test/ory'
import { server } from '@/test/setup'

// The first render of <App /> loads a lazy route on demand, which can exceed
// Testing Library's 1000ms default on a loaded host.
const FIRST_RENDER = { timeout: 4000 }

beforeEach(() => {
  stubOryEnv()
  // jsdom has no matchMedia; the app's Toaster needs it.
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  useSignedOutKratos()
})

afterEach(() => {
  cleanupOry()
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Ory routes in the real router', () => {
  it('shows the sign-in fields after following "Sign in to check"', async () => {
    server.use(http.post(REGISTRATION_UPDATE, () => HttpResponse.error()))
    window.history.pushState(null, '', '/registration')
    render(<App />)
    const user = userEvent.setup()

    const email = await screen.findByLabelText(/e-mail/i, {}, FIRST_RENDER)
    await user.type(email, 'person@example.test')
    await user.type(screen.getByLabelText(/password/i), 'synthetic-registration-password')
    await user.click(screen.getByRole('button', { name: /create account/i }))
    await user.click(await screen.findByRole('link', { name: /sign in to check/i }))

    expect(await screen.findByRole('button', { name: /^sign in$/i })).toBeInTheDocument()
    expect(screen.getByLabelText(/password/i)).toBeInTheDocument()
    expect(screen.queryByText(/could not confirm account creation/i)).not.toBeInTheDocument()
  })

  it.each([
    ['hosted Ory', { VITE_AUTH_PROVIDER: 'ory', VITE_ORY_HOSTED_UI: 'true' }],
    ['the mock provider', { VITE_AUTH_PROVIDER: 'mock', VITE_ORY_HOSTED_UI: 'false' }],
    ['another provider', { VITE_AUTH_PROVIDER: 'keycloak', VITE_ORY_HOSTED_UI: 'false' }],
  ])('exposes no local registration route for %s', async (_label, env) => {
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
    let created = 0
    server.use(
      http.get(REGISTRATION_BROWSER, () => {
        created += 1
        return new HttpResponse(null, { status: 500 })
      })
    )
    window.history.pushState(null, '', '/registration')

    render(<App />)

    // The app settles on the existing sign-in card or its not-found screen.
    await waitFor(() => expect(document.body).toHaveTextContent(/sign in|not found/i), FIRST_RENDER)
    expect(screen.queryByRole('heading', { name: /create account/i })).not.toBeInTheDocument()
    expect(created).toBe(0)
  })
})
