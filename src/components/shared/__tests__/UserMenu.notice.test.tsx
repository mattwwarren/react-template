import { act, cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import { SessionActorChangedError } from '@/auth/sessionRevision'
import { ProtectedRoute } from '@/features/auth/ProtectedRoute'
import {
  acceptDisable,
  CONSENT_DISCARDED,
  chooseLogout,
  DEV_USER,
  disableAccount,
  expectShown,
  LoadingLogoutAuth,
  openAccountConfirmation,
  renderMenu,
  replaceSessionFromAnotherTab,
} from '@/test/userMenu'
import { renderWithProviders } from '@/test/utils'
import { UserMenu } from '../UserMenu'

const FAILURE = 'Provider logout failed.'

/** The first sign-out fails; the next one is settled by the test. */
function failThenHold() {
  let release: () => void = () => {}
  let refuse: (error: Error) => void = () => {}
  const held = new Promise<void>((resolve, reject) => {
    release = resolve
    refuse = reject
  })
  const logout = vi
    .fn<(expectedActorId?: string) => Promise<void>>()
    .mockRejectedValueOnce(new Error(FAILURE))
    .mockReturnValue(held)
  return { logout, release: () => release(), refuse: (error: Error) => refuse(error) }
}

const trigger = () => screen.getByRole('button', { name: /Account menu/ })
const retryButton = () => screen.queryByRole('button', { name: /Retry sign out|Signing out/ })

function renderGuarded(calls: Array<string | undefined>, failures: number) {
  return renderWithProviders(
    <LoadingLogoutAuth calls={calls} failures={failures}>
      <Routes>
        <Route element={<ProtectedRoute />}>
          <Route path="/" element={<UserMenu />} />
        </Route>
        <Route path="/login" element={<h1>Sign in</h1>} />
      </Routes>
    </LoadingLogoutAuth>,
    { withAuth: false }
  )
}

describe('UserMenu account notice', () => {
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

  it.each([
    ['logout', chooseLogout],
    ['self-disable', disableAccount],
  ])('keeps a focused, pending retry after %s', async (_name, start) => {
    const user = userEvent.setup()
    acceptDisable()
    const { logout, refuse } = failThenHold()
    renderMenu({ logout })
    await start(user)
    await waitFor(() => expectShown(FAILURE))

    await user.click(screen.getByRole('button', { name: 'Retry sign out' }))

    const pending = screen.getByRole('button', { name: 'Signing out...' })
    expect(pending).toHaveAttribute('aria-disabled', 'true')
    expect(pending).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(logout).toHaveBeenCalledTimes(2)
    await user.click(trigger())
    expect(await screen.findByRole('menuitem', { name: 'Signing out...' })).toBeVisible()
    expect(screen.queryByRole('menuitem', { name: 'Logout' })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Disable my account' })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')
    pending.focus()

    await act(async () => refuse(new Error(FAILURE)))

    expectShown(FAILURE)
    expect(screen.getByRole('button', { name: 'Retry sign out' })).toHaveFocus()
  })

  it('hides a retryable failure without forgetting the guarded sign-out', async () => {
    const user = userEvent.setup()
    acceptDisable()
    const { logout } = failThenHold()
    renderMenu({ logout })
    await disableAccount(user)
    await waitFor(() => expectShown(FAILURE))

    await user.click(screen.getByRole('button', { name: 'Dismiss' }))

    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    expect(retryButton()).not.toBeInTheDocument()
    expect(trigger()).toHaveFocus()
    await user.click(trigger())
    expect(screen.queryByRole('menuitem', { name: 'Logout' })).not.toBeInTheDocument()
    await user.click(await screen.findByRole('menuitem', { name: 'Retry sign out' }))
    expect(logout).toHaveBeenLastCalledWith(DEV_USER.id)
    expect(retryButton()).toBeVisible()
  })

  it('closes with Escape, after an open menu has had its turn', async () => {
    const user = userEvent.setup()
    const { logout } = failThenHold()
    renderMenu({ logout })
    await chooseLogout(user)
    await waitFor(() => expectShown(FAILURE))

    await user.click(trigger())
    await screen.findByRole('menu')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    expectShown(FAILURE)

    await user.keyboard('{Escape}')

    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    expect(retryButton()).not.toBeInTheDocument()
    expect(trigger()).toHaveFocus()
  })

  it('moves focus to the account menu when a retry can no longer be offered', async () => {
    const user = userEvent.setup()
    acceptDisable()
    const { logout, refuse } = failThenHold()
    renderMenu({ logout })
    await disableAccount(user)
    await waitFor(() => expectShown(FAILURE))
    await user.click(screen.getByRole('button', { name: 'Retry sign out' }))

    await act(async () => refuse(new SessionActorChangedError()))

    expectShown('The confirmed account was disabled.')
    await waitFor(() => expect(trigger()).toHaveFocus())
    await user.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(trigger()).toHaveFocus()
  })

  it('returns focus to the retry when the route guard remounts the menu', async () => {
    const user = userEvent.setup()
    const calls: Array<string | undefined> = []
    renderGuarded(calls, 2)
    await chooseLogout(user)

    await user.click(await screen.findByRole('button', { name: 'Retry sign out' }))

    await waitFor(() => expect(calls).toHaveLength(2))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Retry sign out' })).toHaveFocus()
    )
  })

  it('fills the live region only after the remounted menu has mounted it', async () => {
    const user = userEvent.setup()
    acceptDisable()
    const records: MutationRecord[] = []
    const observer = new MutationObserver((batch) => records.push(...batch))
    renderGuarded([], 1)
    await disableAccount(user)
    observer.observe(document.body, { childList: true, subtree: true })

    await waitFor(() => expectShown('Account disabled. Retry sign out.'))

    const region = screen.getByRole('status')
    records.push(...observer.takeRecords())
    observer.disconnect()
    // Text added to the region itself, not a region inserted already holding it.
    expect(records.some((record) => record.target === region && record.addedNodes.length)).toBe(
      true
    )
  })

  it('forgets a discarded-consent message once the user has signed out', async () => {
    const user = userEvent.setup()
    const first = renderWithProviders(<UserMenu />)
    await openAccountConfirmation(user)
    act(() => replaceSessionFromAnotherTab('replacement-actor'))
    await waitFor(() => expectShown(CONSENT_DISCARDED))

    await act(async () => createMockProvider().logout())
    first.unmount()
    act(() => {
      void createMockProvider().login()
    })
    renderWithProviders(<UserMenu />)

    await screen.findByRole('button', { name: /Account menu/ })
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })
})
