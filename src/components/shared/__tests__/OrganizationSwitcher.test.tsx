import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mockOrganizations } from '@/mocks/factories'
import { apiUrl } from '@/mocks/handlers/utils'
import { server } from '@/test/setup'
import { renderWithProviders } from '@/test/utils'
import { OrganizationSwitcher } from '../OrganizationSwitcher'

describe('OrganizationSwitcher', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('does not render a switcher when the organization list is empty', async () => {
    server.use(
      http.get(apiUrl('/organizations'), () =>
        HttpResponse.json({ items: [], total: 0, page: 1, size: 100, pages: 0 })
      )
    )

    const { queryClient } = renderWithProviders(<OrganizationSwitcher />)

    await waitFor(() =>
      expect(queryClient.getQueryState(['organizations', 'user-orgs'])?.status).toBe('success')
    )
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('shows available organizations when no organization is selected', async () => {
    const user = userEvent.setup()
    renderWithProviders(<OrganizationSwitcher />)

    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    const switcher = await screen.findByRole('button', { name: 'Select Organization' })
    await user.click(switcher)

    const firstOrganization = mockOrganizations[0]
    if (!firstOrganization) throw new Error('Seeded organizations are required')
    expect(
      await screen.findByRole('menuitem', { name: firstOrganization.name })
    ).toBeInTheDocument()
    expect(screen.queryByText('Current')).not.toBeInTheDocument()
  })

  it('shows the current organization and persists selection before requesting reload', async () => {
    const currentOrganization = mockOrganizations[0]
    const nextOrganization = mockOrganizations[1]
    if (!currentOrganization || !nextOrganization) {
      throw new Error('At least two seeded organizations are required')
    }

    localStorage.setItem('selectedOrganizationId', currentOrganization.id)
    const originalLocation = window.location
    const reload = vi.fn()
    Object.defineProperty(window, 'location', {
      value: { href: originalLocation.href, reload },
      writable: true,
    })

    try {
      const user = userEvent.setup()
      renderWithProviders(<OrganizationSwitcher />)

      const switcher = await screen.findByRole('button', { name: currentOrganization.name })
      await user.click(switcher)
      expect(await screen.findByText('Current')).toBeInTheDocument()

      await user.click(screen.getByRole('menuitem', { name: nextOrganization.name }))

      expect(localStorage.getItem('selectedOrganizationId')).toBe(nextOrganization.id)
      expect(reload).toHaveBeenCalledOnce()
      expect(screen.getByRole('button', { name: 'Switching...' })).toBeDisabled()
    } finally {
      Object.defineProperty(window, 'location', {
        value: originalLocation,
        writable: true,
      })
    }
  })
})
