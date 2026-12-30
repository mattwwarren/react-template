import { act, cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, HttpResponse, http } from 'msw'
import { type ReactNode, useState } from 'react'
import { Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext } from '@/auth/AuthContext'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import { SessionActorChangedError } from '@/auth/sessionRevision'
import type { AuthContextValue } from '@/auth/types'
import { ProtectedRoute } from '@/features/auth/ProtectedRoute'
import { apiUrl } from '@/mocks/handlers/utils'
import { server } from '@/test/setup'
import { CONSENT_DISCARDED, openAccountConfirmation } from '@/test/userMenu'
import { renderWithProviders } from '@/test/utils'
import { UserMenu } from '../UserMenu'

const DEV_USER = {
  id: '00000000-0000-0000-0000-000000000000',
  email: 'dev@example.com',
  name: 'Dev User',
}

function renderMenu(auth: Partial<AuthContextValue>) {
  const value: AuthContextValue = {
    user: DEV_USER,
    isAuthenticated: true,
    isLoading: false,
    error: null,
    login: () => {},
    logout: () => {},
    readActorId: () => Promise.resolve(DEV_USER.id),
    ...auth,
  }
  return renderWithProviders(
    <AuthContext.Provider value={value}>
      <UserMenu />
    </AuthContext.Provider>,
    { withAuth: false }
  )
}

/**
 * A provider that loads while it signs out, as Ory does, so ProtectedRoute unmounts the menu.
 * The first sign-out is refused.
 */
function LoadingLogoutAuth({
  calls,
  children,
}: {
  calls: Array<string | undefined>
  children: ReactNode
}): React.ReactElement {
  const [user, setUser] = useState<typeof DEV_USER | null>(DEV_USER)
  const [isLoading, setLoading] = useState(false)
  const value: AuthContextValue = {
    user,
    isAuthenticated: user !== null,
    isLoading,
    error: null,
    login: () => {},
    readActorId: () => Promise.resolve(DEV_USER.id),
    logout: async (expectedActorId) => {
      calls.push(expectedActorId)
      setLoading(true)
      await delay(10)
      setLoading(false)
      if (calls.length === 1) throw new Error('Sign out could not be completed.')
      setUser(null)
    },
  }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

async function disableAccount(user: ReturnType<typeof userEvent.setup>) {
  await openAccountConfirmation(user)
  await user.click(screen.getByRole('button', { name: 'Disable my account' }))
}

function acceptDisable() {
  server.use(http.post(apiUrl('/users/me/disable'), () => new HttpResponse(null, { status: 204 })))
}

function expectShown(text: string) {
  const status = screen.getByRole('status')
  expect(status).toHaveTextContent(text)
  expect(status).not.toHaveClass('sr-only')
}

async function chooseLogout(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /Account menu/ }))
  await user.click(await screen.findByRole('menuitem', { name: 'Logout' }))
}

describe('UserMenu sign-out', () => {
  beforeEach(() => {
    cleanup()
    act(() => {
      resetMockAuth()
      createMockProvider().login()
    })
  })

  afterEach(() => {
    cleanup()
    resetMockAuth()
  })

  it('signs out from the menu without requiring a particular actor', async () => {
    const user = userEvent.setup()
    const logout = vi.fn<(expectedActorId?: string) => void>()
    renderMenu({ logout })

    await chooseLogout(user)

    await waitFor(() => expect(logout).toHaveBeenCalledOnce())
    expect(logout.mock.calls[0]?.[0]).toBeUndefined()
  })

  it('says the account is disabled when the first sign-out fails', async () => {
    const user = userEvent.setup()
    acceptDisable()
    renderMenu({ logout: () => Promise.reject(new Error('Provider logout failed.')) })

    await disableAccount(user)

    await waitFor(() => expectShown('Account disabled. Retry sign out.'))
    expectShown('Provider logout failed.')
    expect(screen.getByRole('button', { name: 'Retry sign out' })).toBeVisible()
  })

  it('keeps the guarded retry when the route guard unmounts the menu', async () => {
    const user = userEvent.setup()
    acceptDisable()
    const calls: Array<string | undefined> = []
    renderWithProviders(
      <LoadingLogoutAuth calls={calls}>
        <Routes>
          <Route element={<ProtectedRoute />}>
            <Route path="/" element={<UserMenu />} />
          </Route>
          <Route path="/login" element={<h1>Sign in</h1>} />
        </Routes>
      </LoadingLogoutAuth>,
      { withAuth: false }
    )

    await disableAccount(user)
    const retry = await screen.findByRole('button', { name: 'Retry sign out' })
    expectShown('Account disabled. Retry sign out.')
    await user.click(retry)

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeVisible()
    expect(calls).toEqual([DEV_USER.id, DEV_USER.id])
  })

  it('offers no retry when the guarded sign-out finds another account', async () => {
    const user = userEvent.setup()
    acceptDisable()
    renderMenu({ logout: () => Promise.reject(new SessionActorChangedError()) })

    await disableAccount(user)

    await waitFor(() => expectShown('The confirmed account was disabled.'))
    expect(screen.queryByRole('button', { name: 'Retry sign out' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('shows discarded consent visibly, in a region mounted before its text', async () => {
    const user = userEvent.setup()
    renderMenu({ readActorId: () => Promise.resolve('replacement-actor') })
    const region = screen.getByRole('status')
    expect(region).toBeEmptyDOMElement()

    await disableAccount(user)

    await waitFor(() => expectShown(CONSENT_DISCARDED))
    expect(screen.getByRole('status')).toBe(region)
  })

  it.each([
    ['is still being checked when the menu unmounts', 'unmount'],
    ['was checked against a session that has since changed', 'revision'],
  ])('sends nothing when consent %s', async (_label, change) => {
    const user = userEvent.setup()
    let posts = 0
    server.use(
      http.post(apiUrl('/users/me/disable'), () => {
        posts += 1
        return new HttpResponse(null, { status: 204 })
      })
    )
    localStorage.setItem('auth_session_revision', 'in:before')
    let release: (actorId: string) => void = () => {}
    const pending = new Promise<string>((resolve) => {
      release = resolve
    })
    const view = renderMenu({ readActorId: () => pending })

    await disableAccount(user)
    if (change === 'unmount') view.unmount()
    else localStorage.setItem('auth_session_revision', 'in:after')
    await act(async () => release(DEV_USER.id))
    await act(async () => delay(20))

    expect(posts).toBe(0)
  })

  it('sends nothing when the actor changes during an outstanding check', async () => {
    const user = userEvent.setup()
    let posts = 0
    server.use(
      http.post(apiUrl('/users/me/disable'), () => {
        posts += 1
        return new HttpResponse(null, { status: 204 })
      })
    )
    let release: (actorId: string) => void = () => {}
    const pending = new Promise<string>((resolve) => {
      release = resolve
    })
    const readActorId = () => pending
    const view = renderMenu({ readActorId })
    await disableAccount(user)

    view.rerender(
      <AuthContext.Provider
        value={{
          user: { ...DEV_USER, id: 'actor-b' },
          isAuthenticated: true,
          isLoading: false,
          error: null,
          login: () => {},
          logout: () => {},
          readActorId,
        }}
      >
        <UserMenu />
      </AuthContext.Provider>
    )
    await act(async () => release(DEV_USER.id))
    await act(async () => delay(20))

    expect(posts).toBe(0)
  })

  it('drops the guarded retry once another account is signed in', async () => {
    const user = userEvent.setup()
    acceptDisable()
    const value: AuthContextValue = {
      user: DEV_USER,
      isAuthenticated: true,
      isLoading: false,
      error: null,
      login: () => {},
      readActorId: () => Promise.resolve(DEV_USER.id),
      logout: () => Promise.reject(new Error('Provider logout failed.')),
    }
    const view = renderMenu(value)
    await disableAccount(user)
    await screen.findByRole('button', { name: 'Retry sign out' })

    view.rerender(
      <AuthContext.Provider value={{ ...value, user: { ...DEV_USER, id: 'actor-b' } }}>
        <UserMenu />
      </AuthContext.Provider>
    )

    expectShown('A different account is signed in now')
    expect(screen.queryByRole('button', { name: 'Retry sign out' })).not.toBeInTheDocument()
  })

  it('does not call a redirect sign-out failed because the actor is still readable', async () => {
    const user = userEvent.setup()
    acceptDisable()
    let logouts = 0
    // A redirect provider resolves before the browser leaves, with its session still in place.
    renderMenu({
      logout: () => {
        logouts += 1
        return Promise.resolve()
      },
    })

    await disableAccount(user)
    await waitFor(() => expect(logouts).toBe(1))
    await act(async () => delay(20))

    expect(screen.queryByRole('button', { name: 'Retry sign out' })).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })
})
