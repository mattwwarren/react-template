import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { organizationsApi } from '@/api/organizations'
import type { MembershipRole } from '@/api/types'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import { clearSelectedOrganization, setSelectedOrganization } from '@/lib/organization'
import { mockOrganizations } from '@/mocks/factories'
import { apiUrl } from '@/mocks/handlers/utils'
import { server } from '@/test/setup'
import { renderWithProviders } from '@/test/utils'
import { OrganizationDetailPage } from '../OrganizationDetailPage'
import { OrganizationsTable } from '../OrganizationsTable'

const organization = mockOrganizations[0]

function renderDetails(id = organization?.id ?? '') {
  return renderWithProviders(
    <Routes>
      <Route path="/organizations/:id" element={<OrganizationDetailPage />} />
    </Routes>,
    { routerProps: { initialEntries: [`/organizations/${id}`] } }
  )
}

describe('OrganizationAccess', () => {
  beforeEach(() => {
    cleanup()
    act(() => {
      resetMockAuth()
      createMockProvider().login()
      if (organization) setSelectedOrganization(organization.id)
    })
  })

  afterEach(() => {
    cleanup()
    resetMockAuth()
    clearSelectedOrganization()
  })

  it('shows the exact owner confirmation from fresh detail without requiring expanded members', async () => {
    if (!organization) throw new Error('Seeded organization required')
    const { users: _users, ...metadata } = organization
    server.use(
      http.get(apiUrl('/organizations/:id'), () =>
        HttpResponse.json({ ...metadata, enabled: true, caller_role: 'owner' })
      )
    )
    renderDetails()

    const action = await screen.findByRole('button', { name: 'Disable organization' })
    expect(action).toBeVisible()
    expect(screen.getAllByText('Member list unavailable')).toHaveLength(2)
    fireEvent.click(action)
    expect(screen.getByRole('alertdialog')).toHaveTextContent(
      `Disabling ${organization.name} will prevent members from accessing its resources. Data and memberships will be kept. Enabled owners can still find and re-enable the organization.`
    )
  })

  it('does not present a member count for enabled metadata-only discovery rows', () => {
    if (!organization) throw new Error('Seeded organization required')
    const { users: _users, ...metadata } = organization
    renderWithProviders(
      <OrganizationsTable
        data={[{ ...metadata, enabled: true, caller_role: 'owner' }]}
        isLoading={false}
      />
    )

    expect(screen.getByText('Members unavailable')).toBeVisible()
  })

  it.each([
    ['admin', 'admin' as MembershipRole],
    ['member', 'member' as MembershipRole],
    ['explicit null', null],
    ['omitted', undefined],
  ])('hides owner controls for %s caller role', async (_label, callerRole) => {
    if (!organization) throw new Error('Seeded organization required')
    const detail = {
      ...organization,
      enabled: true,
      ...(callerRole === undefined ? {} : { caller_role: callerRole }),
    }
    server.use(http.get(apiUrl('/organizations/:id'), () => HttpResponse.json(detail)))
    renderDetails()

    await screen.findByRole('heading', { name: organization.name })
    expect(screen.queryByRole('button', { name: 'Disable organization' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Re-enable organization' })).not.toBeInTheDocument()
  })

  it('lets an owner restore a disabled organization with no member expansion', async () => {
    if (!organization) throw new Error('Seeded organization required')
    await organizationsApi.disable(organization.id)
    renderDetails()

    expect(await screen.findByText('Member access is disabled')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Re-enable organization' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()
  })

  it('requires selecting the route organization before loading scoped detail', async () => {
    const other = mockOrganizations[1]
    if (!organization || !other) throw new Error('Seeded organizations required')
    setSelectedOrganization(other.id)
    renderDetails(organization.id)

    expect(await screen.findByRole('button', { name: 'Select organization' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Disable organization' })).not.toBeInTheDocument()
  })

  it('keeps a refusal visible and refreshes owner authority before showing controls again', async () => {
    if (!organization) throw new Error('Seeded organization required')
    let detailReads = 0
    server.use(
      http.get(apiUrl('/organizations/:id'), () => {
        detailReads += 1
        return HttpResponse.json({
          ...organization,
          enabled: true,
          caller_role: detailReads === 1 ? 'owner' : 'member',
          users: [],
        })
      }),
      http.post(apiUrl(`/organizations/${organization.id}/disable`), () =>
        HttpResponse.json({ detail: 'Owner role changed.' }, { status: 403 })
      )
    )
    renderDetails()
    fireEvent.click(await screen.findByRole('button', { name: 'Disable organization' }))
    fireEvent.click(screen.getByRole('button', { name: 'Disable organization' }))

    expect(await screen.findByRole('status')).toHaveTextContent('Owner role changed.')
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Disable organization' })).not.toBeInTheDocument()
    )
  })
})
