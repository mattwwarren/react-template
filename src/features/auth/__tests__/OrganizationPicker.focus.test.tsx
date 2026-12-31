import { act, cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import { Layout } from '@/components/layout'
import { clearSelectedOrganization } from '@/lib/organization'
import { holdDiscovery, loneOrganization, openAccountConfirmation } from '@/test/userMenu'
import { renderWithProviders } from '@/test/utils'
import { AuthCallback } from '../AuthCallback'
import { OrganizationPicker } from '../OrganizationPicker'

type User = ReturnType<typeof userEvent.setup>

const accountButton = () => screen.getByRole('button', { name: /Account menu/ })
type Place = [string, (user: User) => Promise<void>]
const MENU_PLACES: Place[] = [
  ['the account button', async () => act(() => accountButton().focus())],
  ['the open account menu', (user) => user.click(accountButton())],
]
const PLACES: Place[] = [...MENU_PLACES, ['the account confirmation', openAccountConfirmation]]

/** The post-login callback beside the app shell it hands over to. */
function renderCallback() {
  renderWithProviders(
    <Routes>
      <Route path="/auth/callback" element={<AuthCallback />} />
      <Route element={<Layout />}>
        <Route path="/" element={<p>Arrived</p>} />
      </Route>
    </Routes>,
    { routerProps: { initialEntries: ['/auth/callback?aal=aal1'] } }
  )
}

describe('OrganizationPicker focus', () => {
  beforeEach(() => {
    cleanup()
    sessionStorage.clear()
    act(() => {
      resetMockAuth()
      createMockProvider().login()
      clearSelectedOrganization()
    })
  })

  afterEach(() => {
    cleanup()
    sessionStorage.clear()
    resetMockAuth()
    clearSelectedOrganization()
  })

  it.each(PLACES)('moves focus from %s to the welcome title', async (_name, takeFocus) => {
    const user = userEvent.setup()
    const release = holdDiscovery([])
    renderWithProviders(<OrganizationPicker onSelect={vi.fn()} />)
    await takeFocus(user)
    expect(document.body).not.toHaveFocus()

    await act(async () => release())

    await waitFor(() => expect(screen.getByText('Welcome!')).toHaveFocus())
  })

  it.each(MENU_PLACES)(
    'moves focus from %s to the header account button after an auto-selection',
    async (_name, takeFocus) => {
      const user = userEvent.setup()
      const release = holdDiscovery([loneOrganization()])
      renderCallback()
      await screen.findByText('Loading organizations...')
      await takeFocus(user)
      expect(document.body).not.toHaveFocus()

      await act(async () => release())

      await screen.findByText('Arrived')
      await waitFor(() => expect(accountButton()).toHaveFocus())
    }
  )

  // An open confirmation holds the auto-selection, so it is closed before the picker is left.
  it.each([
    ['Cancel', (user: User) => user.click(screen.getByRole('button', { name: 'Cancel' }))],
    ['Escape', (user: User) => user.keyboard('{Escape}')],
  ])('hands focus to the header account button after %s releases it', async (_name, close) => {
    const user = userEvent.setup()
    const release = holdDiscovery([loneOrganization()])
    renderCallback()
    await screen.findByText('Loading organizations...')
    await openAccountConfirmation(user)
    await act(async () => release())
    await screen.findByText(/^Selecting /)
    expect(screen.queryByText('Arrived')).not.toBeInTheDocument()

    await close(user)

    await screen.findByText('Arrived')
    await waitFor(() => expect(accountButton()).toHaveFocus())
  })

  it.each([
    ['there is no organization', [], 'Welcome!'],
    ['one is auto-selected', [loneOrganization()], 'Arrived'],
  ])('leaves focus alone on a load where %s', async (_name, organizations, arrived) => {
    const release = holdDiscovery(organizations)
    renderCallback()
    await screen.findByText('Loading organizations...')

    await act(async () => release())

    await screen.findByText(arrived)
    await act(async () => {})
    expect(document.body).toHaveFocus()
  })
})
