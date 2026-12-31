import { act, cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { organizationsApi } from '@/api/organizations'
import { holdForConsent } from '@/auth/consentHold'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import { organizationKeys } from '@/hooks/useOrganizations'
import {
  clearSelectedOrganization,
  getSelectedOrganization,
  setSelectedOrganization,
} from '@/lib/organization'
import { mockOrganizations } from '@/mocks/factories'
import { apiUrl } from '@/mocks/handlers/utils'
import { server } from '@/test/setup'
import { renderWithProviders } from '@/test/utils'
import { OrganizationSwitcher } from '../OrganizationSwitcher'

describe('OrganizationSwitcher', () => {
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

  it('marks a disabled current organization in the trigger and switch choices', async () => {
    const user = userEvent.setup()
    const organization = mockOrganizations[0]
    if (!organization) throw new Error('Seeded organization required')
    setSelectedOrganization(organization.id)
    await organizationsApi.disable(organization.id)

    renderWithProviders(<OrganizationSwitcher />)

    const trigger = await screen.findByRole('button', { name: /Disabled/ })
    expect(trigger).toBeVisible()
    expect(trigger).toHaveTextContent(organization.name)
    await user.click(trigger)
    const menuItem = await screen.findByRole('menuitem', { name: /Disabled.*Current/ })
    expect(menuItem).toBeVisible()
    expect(menuItem).toHaveTextContent(organization.name)
  })

  it('pauses switching while a self-disable request is out, and says why', async () => {
    const user = userEvent.setup()
    const [current, next] = mockOrganizations
    if (!current || !next) throw new Error('Two seeded organizations required')
    setSelectedOrganization(current.id)
    const release = holdForConsent()
    renderWithProviders(<OrganizationSwitcher />)

    await user.click(await screen.findByRole('button', { name: current.name }))

    const choice = await screen.findByRole('menuitem', { name: next.name })
    expect(choice).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('menu')).toHaveTextContent(
      'Organization selection is paused until the account disable is finished.'
    )
    act(() => release())
    expect(choice).not.toHaveAttribute('aria-disabled')
  })

  it('does not render a switcher when there are no organizations', async () => {
    server.use(
      http.get(apiUrl('/organizations'), () =>
        HttpResponse.json({ items: [], total: 0, page: 1, size: 100, pages: 0 })
      )
    )

    const { queryClient } = renderWithProviders(<OrganizationSwitcher />)

    await waitFor(() =>
      expect(
        queryClient.getQueryCache().findAll({ queryKey: organizationKeys.discoveries() })[0]?.state
          .status
      ).toBe('success')
    )
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('offers the organizations when none is selected', async () => {
    const user = userEvent.setup()
    renderWithProviders(<OrganizationSwitcher />)

    await user.click(await screen.findByRole('button', { name: 'Select Organization' }))

    const first = mockOrganizations[0]
    if (!first) throw new Error('Seeded organizations required')
    expect(await screen.findByRole('menuitem', { name: first.name })).toBeInTheDocument()
    expect(screen.queryByText('Current')).not.toBeInTheDocument()
  })

  it('persists a new selection before reloading, and ignores the current one', async () => {
    const [current, next] = mockOrganizations
    if (!current || !next) throw new Error('Two seeded organizations required')
    setSelectedOrganization(current.id)
    const originalLocation = window.location
    const reload = vi.fn(() => {
      expect(getSelectedOrganization()).toBe(next.id)
    })
    Object.defineProperty(window, 'location', {
      value: { href: originalLocation.href, origin: originalLocation.origin, reload },
      writable: true,
    })

    try {
      const user = userEvent.setup()
      renderWithProviders(<OrganizationSwitcher />)
      const trigger = await screen.findByRole('button', { name: current.name })
      expect(trigger).toHaveAttribute('title', current.name)

      await user.click(trigger)
      await user.click(await screen.findByRole('menuitem', { name: /Current/ }))
      expect(reload).not.toHaveBeenCalled()
      expect(screen.queryByText('Switching...')).not.toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: current.name }))
      await user.click(await screen.findByRole('menuitem', { name: next.name }))

      expect(reload).toHaveBeenCalledOnce()
      expect(screen.getByRole('button', { name: 'Switching...' })).toBeDisabled()
    } finally {
      Object.defineProperty(window, 'location', { value: originalLocation, writable: true })
    }
  })
})
