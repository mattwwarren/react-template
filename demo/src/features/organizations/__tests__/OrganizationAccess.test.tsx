import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { Route, Routes } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { organizationsApi } from '@/api/organizations'
import type { MembershipRole } from '@/api/types'
import { AuthContext } from '@/auth/AuthContext'
import { createMockProvider, DEFAULT_USER, resetMockAuth } from '@/auth/providers/mock'
import type { AuthContextValue } from '@/auth/types'
import { clearSelectedOrganization, setSelectedOrganization } from '@/lib/organization'
import { mockOrganizations } from '@/mocks/factories'
import { apiUrl } from '@/mocks/handlers/utils'
import { server } from '@/test/setup'
import { renderWithProviders } from '@/test/utils'
import { OrganizationDetailPage } from '../OrganizationDetailPage'
import { OrganizationsTable } from '../OrganizationsTable'

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), promise: vi.fn() },
}))

const organization = mockOrganizations[0]

/** With `auth`, the page reads that provider context instead of the mock provider. */
function renderDetails(id = organization?.id ?? '', auth?: AuthContextValue) {
  const routes = (
    <Routes>
      <Route path="/organizations/:id" element={<OrganizationDetailPage />} />
    </Routes>
  )
  return renderWithProviders(
    auth ? <AuthContext.Provider value={auth}>{routes}</AuthContext.Provider> : routes,
    { routerProps: { initialEntries: [`/organizations/${id}`] }, withAuth: !auth }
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

  // Ids in the form each provider issues. None is a member id, and none may matter.
  const PROVIDER_USERS = [
    ['mock', DEFAULT_USER.id],
    ['ory', '9f1c4e52-7a0b-4c8d-9d2e-3b6a1f0c5e84'],
    ['auth0', 'auth0|5f7c8ec7c33c6c004bbafe82'],
    ['cognito', 'c4a1d9e2-0b37-4f6a-8e15-72d3b9f4a601'],
    ['keycloak', 'f2e8b7c4-1a95-4d30-b6c8-5e0a9d37f214'],
  ] as const

  describe.each(PROVIDER_USERS)('with a %s user', (_provider, userId) => {
    it.each([
      ['offers', 'owner', 1],
      ['withholds', 'member', 0],
    ])('%s owner controls for the %s caller role', async (_verb, callerRole, buttons) => {
      if (!organization) throw new Error('Seeded organization required')
      server.use(
        http.get(apiUrl('/organizations/:id'), () =>
          HttpResponse.json({ ...organization, enabled: true, caller_role: callerRole })
        )
      )
      renderDetails(organization.id, {
        user: { id: userId, email: 'person@example.test', name: 'Person' },
        isAuthenticated: true,
        isLoading: false,
        error: null,
        login: () => {},
        logout: () => {},
        readActorId: () => Promise.resolve(userId),
      })

      await screen.findByRole('heading', { name: organization.name })
      expect(screen.queryAllByRole('button', { name: 'Disable organization' })).toHaveLength(
        buttons
      )
    })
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
    expect(screen.getByRole('alertdialog')).toHaveAccessibleName('Disable organization')
    expect(screen.getByRole('alertdialog')).toHaveAccessibleDescription(
      `Disabling ${organization.name} will prevent members from accessing its resources. Data and memberships will be kept. Enabled owners can still find and re-enable the organization.`
    )
  })

  it.each([
    ['an omitted', undefined],
    ['an empty', []],
  ])('does not count members from %s list on an enabled row', (_label, users) => {
    if (!organization) throw new Error('Seeded organization required')
    const { users: _users, ...metadata } = organization
    renderWithProviders(
      <OrganizationsTable
        data={[{ ...metadata, enabled: true, caller_role: 'owner', ...(users && { users }) }]}
        isLoading={false}
      />
    )

    expect(screen.getByText('Members unavailable')).toBeVisible()
  })

  describe.each([true, false])('with enabled: %s', (enabled) => {
    it.each([
      ['admin', 'admin' as MembershipRole],
      ['member', 'member' as MembershipRole],
      ['explicit null', null],
      ['omitted', undefined],
    ])('hides owner controls for %s caller role', async (_label, callerRole) => {
      if (!organization) throw new Error('Seeded organization required')
      const { caller_role: _seeded, ...base } = organization
      const detail = {
        ...base,
        enabled,
        ...(callerRole === undefined ? {} : { caller_role: callerRole }),
      }
      if (callerRole === undefined) expect(detail).not.toHaveProperty('caller_role')
      server.use(http.get(apiUrl('/organizations/:id'), () => HttpResponse.json(detail)))
      renderDetails()

      await screen.findByRole('heading', { name: organization.name })
      if (!enabled) await screen.findByText('Member access is disabled')
      expect(screen.queryByRole('button', { name: 'Disable organization' })).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Re-enable organization' })
      ).not.toBeInTheDocument()
    })
  })

  it('takes the role from the response, not from a member who looks like the signed-in user', async () => {
    if (!organization) throw new Error('Seeded organization required')
    const lookalike = { id: DEFAULT_USER.id, email: DEFAULT_USER.email, name: DEFAULT_USER.name }
    server.use(
      http.get(apiUrl('/organizations/:id'), () =>
        HttpResponse.json({
          ...organization,
          enabled: true,
          caller_role: 'member',
          users: [{ ...lookalike, role: 'owner' }],
        })
      )
    )
    renderDetails()

    await screen.findByRole('heading', { name: organization.name })
    expect(screen.queryByRole('button', { name: 'Disable organization' })).not.toBeInTheDocument()
  })

  it('offers owner actions to an owner whose provider id matches no listed member', async () => {
    if (!organization) throw new Error('Seeded organization required')
    server.use(
      http.get(apiUrl('/organizations/:id'), () =>
        HttpResponse.json({ ...organization, enabled: true, caller_role: 'owner', users: [] })
      )
    )
    renderDetails()

    expect(await screen.findByRole('button', { name: 'Disable organization' })).toBeVisible()
  })

  it('sends one request when disable is confirmed again while pending', async () => {
    let posts = 0
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    server.use(
      http.post(apiUrl('/organizations/:id/disable'), async () => {
        posts += 1
        await held
        return new HttpResponse(null, { status: 204 })
      })
    )
    renderDetails()
    fireEvent.click(await screen.findByRole('button', { name: 'Disable organization' }))
    const confirm = within(screen.getByRole('alertdialog')).getByRole('button', {
      name: 'Disable organization',
    })

    fireEvent.click(confirm)
    fireEvent.click(confirm)
    await waitFor(() => expect(confirm).toHaveAttribute('aria-disabled', 'true'))
    fireEvent.click(confirm)
    await act(async () => release())

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(posts).toBe(1)
  })

  it('keeps the disable confirmation open on Escape while its request is in flight', async () => {
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let posts = 0
    server.use(
      http.post(apiUrl('/organizations/:id/disable'), async () => {
        posts += 1
        await held
        return new HttpResponse(null, { status: 204 })
      })
    )
    renderDetails()
    fireEvent.click(await screen.findByRole('button', { name: 'Disable organization' }))
    const dialog = screen.getByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Disable organization' }))
    await waitFor(() => expect(posts).toBe(1))

    fireEvent.keyDown(dialog, { key: 'Escape' })

    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    await act(async () => release())
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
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

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Owner role changed.'))
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Disable organization' })).not.toBeInTheDocument()
    )
  })

  it('reports a failed detail read and recovers on retry', async () => {
    if (!organization) throw new Error('Seeded organization required')
    let fail = true
    server.use(
      http.get(apiUrl('/organizations/:id'), () =>
        fail
          ? HttpResponse.json({ detail: 'Detail access was refused.' }, { status: 403 })
          : HttpResponse.json({ ...organization, enabled: true, caller_role: 'owner' })
      )
    )
    renderDetails()

    expect(await screen.findByText('Detail access was refused.')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Disable organization' })).not.toBeInTheDocument()
    fail = false
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('button', { name: 'Disable organization' })).toBeVisible()
  })

  it('keeps the organization disabled when re-enabling is refused', async () => {
    if (!organization) throw new Error('Seeded organization required')
    await organizationsApi.disable(organization.id)
    let posts = 0
    server.use(
      http.post(apiUrl('/organizations/:id/enable'), () => {
        posts += 1
        return HttpResponse.json({ detail: 'Owner role changed.' }, { status: 403 })
      })
    )
    renderDetails()

    fireEvent.click(await screen.findByRole('button', { name: 'Re-enable organization' }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Owner role changed.', undefined))
    expect(posts).toBe(1)
    expect(await screen.findByText('Member access is disabled')).toBeVisible()
    expect(screen.queryByText(`${organization.name} re-enabled.`)).not.toBeInTheDocument()
  })

  it('shows metadata only, and no owner action, when another organization is selected', async () => {
    const other = mockOrganizations[1]
    if (!organization || !other) throw new Error('Seeded organizations required')
    await organizationsApi.disable(organization.id)
    setSelectedOrganization(other.id)
    renderDetails(organization.id)

    expect(
      await screen.findByText(
        'This organization is disabled. Its owner can re-enable access from this page.'
      )
    ).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Re-enable organization' })).not.toBeInTheDocument()
  })

  it('reports an unknown organization and a failed discovery without owner actions', async () => {
    renderDetails('unknown-organization')
    expect(await screen.findByRole('heading', { name: 'Organization not found' })).toBeVisible()
    cleanup()

    server.use(
      http.get(apiUrl('/organizations'), () =>
        HttpResponse.json({ detail: 'Discovery was refused.' }, { status: 403 })
      )
    )
    renderDetails('unknown-organization')
    expect(await screen.findByText('Discovery was refused.')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Disable organization' })).not.toBeInTheDocument()
  })

  it('renames an enabled organization from detail', async () => {
    if (!organization) throw new Error('Seeded organization required')
    renderDetails()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Renamed Organization' } })
    fireEvent.click(screen.getByRole('button', { name: /save|update/i }))

    expect(await screen.findByRole('heading', { name: 'Renamed Organization' })).toBeVisible()
  })

  it('deletes an enabled organization only after confirmation', async () => {
    if (!organization) throw new Error('Seeded organization required')
    let deletes = 0
    server.use(
      http.delete(apiUrl('/organizations/:id'), () => {
        deletes += 1
        return new HttpResponse(null, { status: 204 })
      })
    )
    renderDetails()
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    expect(deletes).toBe(0)
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(deletes).toBe(1))
  })
})
