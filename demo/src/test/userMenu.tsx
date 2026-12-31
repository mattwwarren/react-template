import { screen } from '@testing-library/react'
import type userEvent from '@testing-library/user-event'
import { delay, HttpResponse, http } from 'msw'
import { type ReactNode, useState } from 'react'
import { AuthContext } from '@/auth/AuthContext'
import type { AuthContextValue } from '@/auth/types'
import { UserMenu } from '@/components/shared/UserMenu'
import { mockOrganizations } from '@/mocks/factories'
import { apiUrl } from '@/mocks/handlers/utils'
import { server } from '@/test/setup'
import { renderWithProviders } from '@/test/utils'

export const CONSENT_DISCARDED =
  'Your session changed or could not be verified. Check which account is signed in and confirm again.'

export async function openAccountConfirmation(
  user: ReturnType<typeof userEvent.setup>
): Promise<void> {
  await user.click(screen.getByRole('button', { name: /Account menu/ }))
  await user.click(await screen.findByRole('menuitem', { name: 'Disable my account' }))
}

/** Answer the self-disable POST only when the test releases it. */
export function holdDisablePost(response: () => Response = noContent) {
  let posts = 0
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  server.use(
    http.post(apiUrl('/users/me/disable'), async () => {
      posts += 1
      await gate
      return response()
    })
  )
  return { release: () => release(), posts: () => posts }
}

function noContent(): Response {
  return new HttpResponse(null, { status: 204 })
}

/**
 * Keep organization discovery pending until the returned release is called. It then answers with
 * `organizations`, or hands the read on to the default handler when there are none to give.
 */
export function holdDiscovery(organizations?: object[]): () => void {
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  server.use(
    http.get(apiUrl('/organizations'), async () => {
      await gate
      if (!organizations) return undefined
      const total = organizations.length
      return HttpResponse.json({ items: organizations, total, page: 1, size: 100, pages: 1 })
    })
  )
  return () => release()
}

/** An enabled organization that discovery can return alone, so the picker selects it. */
export function loneOrganization() {
  const organization = mockOrganizations[0]
  if (!organization) throw new Error('Seeded organization required')
  return { ...organization, enabled: true, caller_role: 'member' }
}

/** Replace the mock session as another tab would. */
export function replaceSessionFromAnotherTab(id: string): void {
  localStorage.setItem(
    'mock_auth_user',
    JSON.stringify({ id, email: `${id}@example.test`, name: 'Replacement' })
  )
  window.dispatchEvent(new StorageEvent('storage', { key: 'mock_auth_user' }))
}

/** The session moves on in another tab while the signed-in account stays the same. */
export function advanceSessionFromAnotherTab(): void {
  localStorage.setItem('auth_session_revision', 'in:elsewhere')
  window.dispatchEvent(new StorageEvent('storage', { key: 'auth_session_revision' }))
}

export const DEV_USER = {
  id: '00000000-0000-0000-0000-000000000000',
  email: 'dev@example.com',
  name: 'Dev User',
}

/** A settled, signed-in auth context for tests that drive the provider's answers. */
export function signedInAuth(auth: Partial<AuthContextValue>): AuthContextValue {
  return {
    user: DEV_USER,
    isAuthenticated: true,
    isLoading: false,
    error: null,
    login: () => {},
    logout: () => {},
    readActorId: () => Promise.resolve(DEV_USER.id),
    ...auth,
  }
}

export function renderMenu(auth: Partial<AuthContextValue>) {
  return renderWithProviders(
    <AuthContext.Provider value={signedInAuth(auth)}>
      <UserMenu />
    </AuthContext.Provider>,
    { withAuth: false }
  )
}

/**
 * A provider that loads while it signs out, as Ory does, so ProtectedRoute unmounts the menu.
 * The first `failures` sign-outs are refused.
 */
export function LoadingLogoutAuth({
  calls,
  failures = 1,
  children,
}: {
  calls: Array<string | undefined>
  failures?: number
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
      if (calls.length <= failures) throw new Error('Sign out could not be completed.')
      setUser(null)
    },
  }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export async function disableAccount(user: ReturnType<typeof userEvent.setup>) {
  await openAccountConfirmation(user)
  await user.click(screen.getByRole('button', { name: 'Disable my account' }))
}

export function acceptDisable() {
  server.use(http.post(apiUrl('/users/me/disable'), () => new HttpResponse(null, { status: 204 })))
}

export function expectShown(text: string) {
  const status = screen.getByRole('status')
  expect(status).toHaveTextContent(text)
  expect(status).not.toHaveClass('sr-only')
}

export async function chooseLogout(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /Account menu/ }))
  await user.click(await screen.findByRole('menuitem', { name: 'Logout' }))
}
