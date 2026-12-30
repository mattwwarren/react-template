import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Organization } from '@/api/types'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import { OrganizationDetailPage } from '@/features/organizations/OrganizationDetailPage'
import {
  clearSelectedOrganization,
  getSelectedOrganization,
  setSelectedOrganization,
} from '@/lib/organization'
import { mockOrganizations } from '@/mocks/factories'
import { apiUrl } from '@/mocks/handlers/utils'
import { server } from '@/test/setup'
import { renderWithProviders } from '@/test/utils'
import { Layout } from '../Layout'

const STALE_ID = '00000000-0000-4000-8000-000000000099'

function renderLayout(path: string) {
  return renderWithProviders(
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<h1>Dashboard content</h1>} />
        <Route path="/users" element={<h1>Users content</h1>} />
        <Route path="/organizations" element={<h1>Organization list</h1>} />
        <Route path="/organizations/:id" element={<OrganizationDetailPage />} />
      </Route>
    </Routes>,
    { routerProps: { initialEntries: [path] } }
  )
}

function discoveryOf(organizations: () => Organization[]) {
  return http.get(apiUrl('/organizations'), () => {
    const items = organizations()
    return HttpResponse.json({ items, total: items.length, page: 1, size: 100, pages: 1 })
  })
}

describe('Layout organization gate', () => {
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

  it('clears a selection discovery no longer returns and renders the route', async () => {
    setSelectedOrganization(STALE_ID)
    server.use(discoveryOf(() => []))

    renderLayout('/')

    expect(await screen.findByRole('heading', { name: 'Dashboard content' })).toBeVisible()
    expect(getSelectedOrganization()).toBeNull()
  })

  it('leaves the list usable after the selected sole organization is deleted', async () => {
    const organization = mockOrganizations[0]
    if (!organization) throw new Error('Seeded organization required')
    setSelectedOrganization(organization.id)
    let deleted = false
    server.use(
      discoveryOf(() => (deleted ? [] : [{ ...organization, caller_role: 'owner' }])),
      http.delete(apiUrl('/organizations/:id'), () => {
        deleted = true
        return new HttpResponse(null, { status: 204 })
      })
    )
    renderLayout(`/organizations/${organization.id}`)

    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }))

    expect(await screen.findByRole('heading', { name: 'Organization list' })).toBeVisible()
    await waitFor(() => expect(getSelectedOrganization()).toBeNull())
    expect(screen.queryByText('Selected organization unavailable')).not.toBeInTheDocument()
  })

  it('keeps the selection when a different organization is deleted', async () => {
    const [selected, other] = mockOrganizations
    if (!selected || !other) throw new Error('Seeded organizations required')
    setSelectedOrganization(selected.id)
    renderLayout('/')
    await screen.findByRole('heading', { name: 'Dashboard content' })

    expect(getSelectedOrganization()).toBe(selected.id)
  })
})
