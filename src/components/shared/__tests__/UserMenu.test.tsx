import { act, cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { type ReactNode, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { organizationsApi } from '@/api/organizations'
import { AuthContext } from '@/auth/AuthContext'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import type { AuthContextValue, AuthUser } from '@/auth/types'
import { clearSelectedOrganization, setSelectedOrganization } from '@/lib/organization'
import { mockOrganizations } from '@/mocks/factories'
import { apiUrl } from '@/mocks/handlers/utils'
import { server } from '@/test/setup'
import { renderWithProviders } from '@/test/utils'
import { UserMenu } from '../UserMenu'

const ACCOUNT_WARNING =
  'Disabling your account will sign you out and prevent you from accessing this application through any of your linked identities. You cannot undo this action.'

async function openAccountConfirmation(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole('button', { name: /Account menu/ }))
  await user.click(await screen.findByRole('menuitem', { name: 'Disable my account' }))
}

function LogoutRetryAuth({ children }: { children: ReactNode }): React.ReactElement {
  const [user, setUser] = useState<AuthUser | null>({
    id: '00000000-0000-0000-0000-000000000000',
    email: 'dev@example.com',
    name: 'Dev User',
  })
  const [logoutCalls, setLogoutCalls] = useState(0)
  const value: AuthContextValue = {
    user,
    isAuthenticated: user !== null,
    isLoading: false,
    error: null,
    login: () => {},
    readActorId: () => createMockProvider().readActorId(),
    logout: async () => {
      setLogoutCalls((count) => count + 1)
      if (logoutCalls === 0) throw new Error('Provider logout failed.')
      createMockProvider().logout()
      setUser(null)
    },
  }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

function ProviderReportedLogoutFailureAuth({
  children,
}: {
  children: ReactNode
}): React.ReactElement {
  const [user, setUser] = useState<AuthUser | null>({
    id: '00000000-0000-0000-0000-000000000000',
    email: 'dev@example.com',
    name: 'Dev User',
  })
  const [error, setError] = useState<string | null>(null)
  const [logoutFailed, setLogoutFailed] = useState(false)
  const value: AuthContextValue = {
    user,
    isAuthenticated: user !== null,
    isLoading: false,
    error,
    login: () => {},
    readActorId: () => createMockProvider().readActorId(),
    logout: async () => {
      if (!logoutFailed) {
        setLogoutFailed(true)
        setUser(null)
        setError('Sign out could not be completed.')
        return
      }
      createMockProvider().logout()
      setError(null)
    },
  }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

const CONSENT_DISCARDED =
  'Your session changed or could not be verified. Check which account is signed in and confirm again.'

const DEV_USER: AuthUser = {
  id: '00000000-0000-0000-0000-000000000000',
  email: 'dev@example.com',
  name: 'Dev User',
}

/** Auth context whose identity check the test controls, as a provider's SDK would. */
function ControlledReaderAuth({
  reader,
  children,
}: {
  reader: () => Promise<string | null>
  children: ReactNode
}): React.ReactElement {
  const value: AuthContextValue = {
    user: DEV_USER,
    isAuthenticated: true,
    isLoading: false,
    error: null,
    login: () => {},
    readActorId: reader,
    logout: () => {},
  }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

function countDisablePosts(): () => number {
  let posts = 0
  server.use(
    http.post(apiUrl('/users/me/disable'), () => {
      posts += 1
      return new HttpResponse(null, { status: 204 })
    })
  )
  return () => posts
}

describe('UserMenu account disable', () => {
  beforeEach(() => {
    cleanup()
    act(() => {
      resetMockAuth()
      createMockProvider().login()
      clearSelectedOrganization()
    })
  })

  afterEach(() => {
    cleanup()
    resetMockAuth()
    clearSelectedOrganization()
  })

  it('shows the exact warning, focuses Cancel, and sends nothing when canceled', async () => {
    const user = userEvent.setup()
    let posts = 0
    server.use(
      http.post(apiUrl('/users/me/disable'), () => {
        posts += 1
        return new HttpResponse(null, { status: 204 })
      })
    )
    renderWithProviders(<UserMenu />)

    await openAccountConfirmation(user)

    const dialog = screen.getByRole('alertdialog')
    expect(dialog).toHaveAccessibleName('Disable my account')
    expect(dialog).toHaveAccessibleDescription(ACCOUNT_WARNING)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus())
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(posts).toBe(0)
  })

  it('keeps sign-in and displays the server explanation after a 409', async () => {
    const user = userEvent.setup()
    const explanation = 'Server refuses this account action.'
    let posts = 0
    server.use(
      http.post(apiUrl('/users/me/disable'), () => {
        posts += 1
        return HttpResponse.json({ detail: explanation }, { status: 409 })
      })
    )
    renderWithProviders(<UserMenu />)

    await openAccountConfirmation(user)
    await user.click(screen.getByRole('button', { name: 'Disable my account' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(explanation)
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    expect(posts).toBe(1)
  })

  it('invalidates consent after a cross-tab actor change without posting', async () => {
    const user = userEvent.setup()
    let posts = 0
    server.use(
      http.post(apiUrl('/users/me/disable'), () => {
        posts += 1
        return new HttpResponse(null, { status: 204 })
      })
    )
    renderWithProviders(<UserMenu />)

    await openAccountConfirmation(user)
    act(() => {
      localStorage.setItem(
        'mock_auth_user',
        JSON.stringify({
          id: 'replacement-actor',
          email: 'replacement@example.test',
          name: 'Replacement',
        })
      )
      window.dispatchEvent(new StorageEvent('storage', { key: 'mock_auth_user' }))
    })

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'Your session changed or could not be verified. Check which account is signed in and confirm again.'
      )
    )
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(posts).toBe(0)
    await user.click(screen.getByRole('button', { name: /Account menu/ }))
    await user.click(await screen.findByRole('menuitem', { name: 'Disable my account' }))
    expect(screen.getByRole('alertdialog')).toBeVisible()
    expect(posts).toBe(0)
  })

  it('disables a confirmed actor after the only owned organization is disabled', async () => {
    const user = userEvent.setup()
    const organization = mockOrganizations[0]
    if (!organization) throw new Error('Seeded organization required')
    setSelectedOrganization(organization.id)
    await organizationsApi.disable(organization.id)

    renderWithProviders(<UserMenu />)
    await openAccountConfirmation(user)
    await user.click(screen.getByRole('button', { name: 'Disable my account' }))

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Account unavailable' })).toBeDisabled()
    )
    expect(screen.queryByRole('menuitem', { name: 'Disable my account' })).not.toBeInTheDocument()
  })

  it('offers logout retry after 204 without repeating the account-disable POST', async () => {
    const user = userEvent.setup()
    let disablePosts = 0
    server.use(
      http.post(apiUrl('/users/me/disable'), () => {
        disablePosts += 1
        return new HttpResponse(null, { status: 204 })
      })
    )
    renderWithProviders(
      <LogoutRetryAuth>
        <UserMenu />
      </LogoutRetryAuth>,
      { withAuth: false }
    )

    await openAccountConfirmation(user)
    await user.click(screen.getByRole('button', { name: 'Disable my account' }))
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('Provider logout failed.')
    )
    expect(disablePosts).toBe(1)

    await user.click(screen.getByRole('button', { name: /Account menu/ }))
    await user.click(await screen.findByRole('menuitem', { name: 'Retry sign out' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Account unavailable' })).toBeDisabled()
    )
    expect(disablePosts).toBe(1)
  })

  it('keeps provider-reported logout failure reachable after auth state clears', async () => {
    const user = userEvent.setup()
    let disablePosts = 0
    server.use(
      http.post(apiUrl('/users/me/disable'), () => {
        disablePosts += 1
        return new HttpResponse(null, { status: 204 })
      })
    )
    renderWithProviders(
      <ProviderReportedLogoutFailureAuth>
        <UserMenu />
      </ProviderReportedLogoutFailureAuth>,
      { withAuth: false }
    )

    await openAccountConfirmation(user)
    await user.click(screen.getByRole('button', { name: 'Disable my account' }))
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('Sign out could not be completed.')
    )
    expect(disablePosts).toBe(1)

    await user.click(screen.getByRole('button', { name: 'Retry sign out' }))
    await waitFor(() => expect(localStorage.getItem('mock_auth_user')).toBeNull())
    expect(disablePosts).toBe(1)
  })

  it.each([
    ['another actor', () => Promise.resolve<string | null>('replacement-actor')],
    ['a signed-out state', () => Promise.resolve(null)],
    ['a failed check', () => Promise.reject<string | null>(new Error('unavailable'))],
  ])('sends nothing when submission finds %s', async (_label, reader) => {
    const user = userEvent.setup()
    const posts = countDisablePosts()
    renderWithProviders(
      <ControlledReaderAuth reader={reader}>
        <UserMenu />
      </ControlledReaderAuth>,
      { withAuth: false }
    )

    await openAccountConfirmation(user)
    await user.click(screen.getByRole('button', { name: 'Disable my account' }))

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(CONSENT_DISCARDED))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(posts()).toBe(0)
  })

  it('discards consent when a return to the page finds a different actor', async () => {
    const user = userEvent.setup()
    const posts = countDisablePosts()
    renderWithProviders(
      <ControlledReaderAuth reader={() => Promise.resolve('replacement-actor')}>
        <UserMenu />
      </ControlledReaderAuth>,
      { withAuth: false }
    )

    await openAccountConfirmation(user)
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(CONSENT_DISCARDED))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(posts()).toBe(0)
  })

  it('does not submit when the identity check finishes after cancellation', async () => {
    const user = userEvent.setup()
    const posts = countDisablePosts()
    let release: (actorId: string) => void = () => {}
    const pending = new Promise<string | null>((resolve) => {
      release = resolve
    })
    renderWithProviders(
      <ControlledReaderAuth reader={() => pending}>
        <UserMenu />
      </ControlledReaderAuth>,
      { withAuth: false }
    )

    await openAccountConfirmation(user)
    await user.click(screen.getByRole('button', { name: 'Disable my account' }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await act(async () => release(DEV_USER.id))

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(posts()).toBe(0)
  })

  it('submits exactly once for an unchanged actor', async () => {
    const user = userEvent.setup()
    const posts = countDisablePosts()
    renderWithProviders(
      <ControlledReaderAuth reader={() => Promise.resolve(DEV_USER.id)}>
        <UserMenu />
      </ControlledReaderAuth>,
      { withAuth: false }
    )

    await openAccountConfirmation(user)
    await user.dblClick(screen.getByRole('button', { name: 'Disable my account' }))

    await waitFor(() => expect(posts()).toBe(1))
  })

  it('signs out from the menu without sending an account request', async () => {
    const user = userEvent.setup()
    const posts = countDisablePosts()
    renderWithProviders(<UserMenu />)

    await user.click(screen.getByRole('button', { name: /Account menu/ }))
    await user.click(await screen.findByRole('menuitem', { name: 'Logout' }))

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Account unavailable' })).toBeDisabled()
    )
    expect(posts()).toBe(0)
  })
})
