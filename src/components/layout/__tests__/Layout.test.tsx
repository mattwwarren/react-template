import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, HttpResponse, http } from 'msw'
import { Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Organization } from '@/api/types'
import { usersApi } from '@/api/users'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import { OrganizationDetailPage } from '@/features/organizations/OrganizationDetailPage'
import { UsersPage } from '@/features/users/UsersPage'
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

function seeded(): Organization {
  const organization = mockOrganizations[0]
  if (!organization) throw new Error('Seeded organization required')
  return organization
}

function refusedDiscovery() {
  return http.get(apiUrl('/organizations'), () =>
    HttpResponse.json({ detail: 'Insufficient permissions' }, { status: 403 })
  )
}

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

  it('keeps the page when a background discovery refetch fails with data cached', async () => {
    const organization = seeded()
    setSelectedOrganization(organization.id)
    server.use(discoveryOf(() => [organization]))
    const { queryClient } = renderLayout('/')
    await screen.findByRole('heading', { name: 'Dashboard content' })

    server.use(refusedDiscovery())
    await act(() => queryClient.invalidateQueries())
    // Query observers are notified on a timer, after the refetch promise settles.
    await act(() => delay(20))

    expect(screen.getByRole('heading', { name: 'Dashboard content' })).toBeVisible()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('announces a failed first discovery read under a page heading', async () => {
    setSelectedOrganization(seeded().id)
    server.use(refusedDiscovery())

    renderLayout('/')

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Organization access unavailable' })
    ).toBeVisible()
    expect(screen.getByRole('alert')).toHaveTextContent('Insufficient permissions')
    expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible()
  })

  it('keeps the focused retry of the access gate, then moves focus to the page', async () => {
    const organization = seeded()
    setSelectedOrganization(organization.id)
    let reads = 0
    let release: (response: Response) => void = () => {}
    server.use(
      http.get(apiUrl('/organizations'), () => {
        reads += 1
        if (reads === 1) {
          return HttpResponse.json({ detail: 'Insufficient permissions' }, { status: 403 })
        }
        return new Promise<Response>((resolve) => {
          release = resolve
        })
      })
    )
    const user = userEvent.setup()
    renderLayout('/')
    await user.click(await screen.findByRole('button', { name: 'Retry' }))

    const pending = screen.getByRole('button', { name: 'Retrying...' })
    expect(pending).toHaveAttribute('aria-disabled', 'true')
    expect(pending).toHaveFocus()
    expect(screen.getByRole('alert')).toHaveTextContent('Insufficient permissions')
    await waitFor(() => expect(reads).toBe(2))
    await act(async () => release(HttpResponse.json({ detail: 'Still refused' }, { status: 403 })))

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Still refused'))
    const retry = await screen.findByRole('button', { name: 'Retry' })
    expect(retry).toBe(pending)
    expect(retry).toHaveFocus()

    await user.click(retry)
    await waitFor(() => expect(reads).toBe(3))
    await act(async () =>
      release(HttpResponse.json({ items: [organization], total: 1, page: 1, size: 100, pages: 1 }))
    )

    expect(await screen.findByRole('heading', { name: 'Dashboard content' })).toBeVisible()
    await waitFor(() => expect(screen.getByRole('main')).toHaveFocus())
  })

  it('blocks scoped routes, and not the list, while the selection is disabled', async () => {
    const organization = { ...seeded(), enabled: false, caller_role: 'owner' as const }
    setSelectedOrganization(organization.id)
    server.use(discoveryOf(() => [organization]))

    const blocked = renderLayout('/users')
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Organization disabled' })
    ).toBeVisible()
    expect(screen.queryByRole('heading', { name: 'Users content' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View organization details' })).toHaveAttribute(
      'href',
      `/organizations/${organization.id}`
    )
    blocked.unmount()

    renderLayout('/organizations')
    expect(await screen.findByRole('heading', { name: 'Organization list' })).toBeVisible()
  })

  it('recovers when a refused request clears the selection', async () => {
    const organization = seeded()
    setSelectedOrganization(organization.id)
    server.use(
      discoveryOf(() => [organization]),
      http.get(apiUrl('/users'), () =>
        HttpResponse.json({ detail: 'Organization access denied' }, { status: 403 })
      )
    )
    const { queryClient } = renderLayout('/')
    await screen.findByRole('heading', { name: 'Dashboard content' })
    queryClient.setQueryData(['users', 'previous-organization'], ['cached'])

    await act(async () => {
      await expect(usersApi.list()).rejects.toThrow('Organization access denied')
    })

    expect(getSelectedOrganization()).toBeNull()
    await waitFor(() =>
      expect(queryClient.getQueryData(['users', 'previous-organization'])).toBeUndefined()
    )
    expect(await screen.findByRole('heading', { name: 'Dashboard content' })).toBeVisible()
  })

  /** The real backend's answer to a tenant route sent without a selection. */
  function refusedUsers(reads: { count: number }, firstDetail?: string) {
    return http.get(apiUrl('/users'), () => {
      reads.count += 1
      const detail =
        reads.count === 1 && firstDetail
          ? firstDetail
          : 'Organization context required but not provided'
      return HttpResponse.json({ detail }, { status: 403 })
    })
  }

  function renderUsersPage() {
    return renderWithProviders(
      <Routes>
        <Route element={<Layout />}>
          <Route path="/users" element={<UsersPage />} />
        </Route>
      </Routes>,
      { routerProps: { initialEntries: ['/users'] } }
    )
  }

  it('does not repeat a refused read when there was no selection to lose', async () => {
    const reads = { count: 0 }
    server.use(refusedUsers(reads))

    renderUsersPage()

    expect(await screen.findByText(/User data unavailable/)).toBeVisible()
    await act(() => delay(100))
    expect(reads.count).toBe(1)
  })

  it('cleans up once when a selection is lost, however the next reads are refused', async () => {
    const organization = seeded()
    setSelectedOrganization(organization.id)
    const reads = { count: 0 }
    server.use(
      discoveryOf(() => [organization]),
      refusedUsers(reads, 'Organization access denied')
    )

    renderUsersPage()

    await waitFor(() => expect(getSelectedOrganization()).toBeNull())
    expect(await screen.findByText(/User data unavailable/)).toBeVisible()
    await act(() => delay(100))
    // The read that lost the selection, and the one unselected read that follows it.
    expect(reads.count).toBe(2)
  })
})
