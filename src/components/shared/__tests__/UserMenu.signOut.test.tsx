import { act, cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext } from '@/auth/AuthContext'
import { resetMockAuth } from '@/auth/providers/mock'
import type { AuthContextValue } from '@/auth/types'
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

async function chooseLogout(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /Account menu/ }))
  await user.click(await screen.findByRole('menuitem', { name: 'Logout' }))
}

describe('UserMenu sign-out', () => {
  beforeEach(() => {
    cleanup()
    act(() => resetMockAuth())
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
})
