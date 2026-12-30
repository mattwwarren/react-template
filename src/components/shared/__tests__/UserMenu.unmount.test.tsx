import { act, cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useAuth } from '@/auth'
import { readConsentNotice } from '@/auth/consentNotice'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import { openAccountConfirmation } from '@/test/userMenu'
import { renderWithProviders } from '@/test/utils'
import { UserMenu } from '../UserMenu'

/** Drops the menu in the same commit that signs out, as a route guard does. */
function GuardedMenu(): React.ReactElement {
  return useAuth().isAuthenticated ? <UserMenu /> : <p>Signed out</p>
}

describe('UserMenu unmount', () => {
  beforeEach(() => {
    act(() => {
      resetMockAuth()
      void createMockProvider().login()
    })
  })

  afterEach(() => {
    cleanup()
    resetMockAuth()
  })

  it('says nothing when no confirmation was open', async () => {
    const view = renderWithProviders(<UserMenu />)
    await screen.findByRole('button', { name: /Account menu/ })

    view.unmount()

    expect(readConsentNotice()).toBe('')
  })

  it.each([
    [
      'Cancel',
      (user: ReturnType<typeof userEvent.setup>) =>
        user.click(screen.getByRole('button', { name: 'Cancel' })),
    ],
    ['Escape', (user: ReturnType<typeof userEvent.setup>) => user.keyboard('{Escape}')],
  ])('says nothing about a confirmation closed with %s', async (_name, close) => {
    const user = userEvent.setup()
    const view = renderWithProviders(<UserMenu />)
    await openAccountConfirmation(user)
    await close(user)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()

    view.unmount()

    expect(readConsentNotice()).toBe('')
  })

  it('leaves no message when signing out removes the menu', async () => {
    const user = userEvent.setup()
    renderWithProviders(<GuardedMenu />)
    await openAccountConfirmation(user)

    await act(async () => createMockProvider().logout())

    expect(screen.getByText('Signed out')).toBeVisible()
    expect(readConsentNotice()).toBe('')
  })
})
