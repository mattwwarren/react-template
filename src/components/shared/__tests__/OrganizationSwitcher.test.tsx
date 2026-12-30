import { act, cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { organizationsApi } from '@/api/organizations'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import { clearSelectedOrganization, setSelectedOrganization } from '@/lib/organization'
import { mockOrganizations } from '@/mocks/factories'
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
})
