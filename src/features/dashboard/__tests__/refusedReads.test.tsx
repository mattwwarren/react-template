import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import { OrganizationsPage } from '@/features/organizations/OrganizationsPage'
import { UsersPage } from '@/features/users/UsersPage'
import { clearSelectedOrganization, setSelectedOrganization } from '@/lib/organization'
import { mockOrganizations } from '@/mocks/factories'
import { apiUrl } from '@/mocks/handlers/utils'
import { server } from '@/test/setup'
import { renderWithProviders } from '@/test/utils'
import { DashboardPage } from '../DashboardPage'

const organization = mockOrganizations[0]
if (!organization) throw new Error('Seeded organization required')

const refused = () => HttpResponse.json({ detail: 'Insufficient permissions' }, { status: 403 })

describe('a refused read', () => {
  beforeEach(() => {
    cleanup()
    act(() => {
      resetMockAuth()
      createMockProvider().login()
      setSelectedOrganization(organization.id)
    })
  })

  afterEach(() => {
    cleanup()
    resetMockAuth()
    clearSelectedOrganization()
  })

  it.each([
    ['users', UsersPage, '/users', 'No users found'],
    ['organizations', OrganizationsPage, '/organizations', 'No organizations found'],
  ])(
    'shows the %s list as unavailable, with a retry, not as empty',
    async (_name, Page, path, empty) => {
      server.use(http.get(apiUrl(path), refused, { once: true }))
      const user = userEvent.setup()
      renderWithProviders(<Page />)

      expect(await screen.findByRole('alert')).toHaveTextContent(
        /data unavailable: Insufficient permissions/
      )
      expect(screen.queryByText(empty)).not.toBeInTheDocument()
      expect(screen.queryByRole('table')).not.toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: /^Retry / }))
      expect(await screen.findByRole('table')).toBeVisible()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    }
  )

  it('shows dashboard counts as unavailable, not zero', async () => {
    server.use(
      http.get(apiUrl('/users'), refused, { once: true }),
      http.get(apiUrl('/organizations'), refused, { once: true })
    )
    const user = userEvent.setup()
    renderWithProviders(<DashboardPage />)

    await waitFor(() => expect(screen.getAllByText('Unavailable')).toHaveLength(2))
    expect(screen.getAllByRole('alert')).toHaveLength(2)

    for (const retry of screen.getAllByRole('button', { name: /Retry/ })) await user.click(retry)
    await waitFor(() => expect(screen.queryByText('Unavailable')).not.toBeInTheDocument())
  })

  it.each([
    ['users', UsersPage, '/users', 'User data'],
    ['organizations', OrganizationsPage, '/organizations', 'Organization data'],
    ['dashboard', DashboardPage, '/users', 'User data'],
  ])(
    'words a failed refresh of the %s data as stale, not unavailable',
    async (_name, Page, path, subject) => {
      const { queryClient } = renderWithProviders(<Page />)
      await waitFor(() => expect(queryClient.isFetching()).toBe(0))
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()

      server.use(http.get(apiUrl(path), refused))
      await act(() => queryClient.invalidateQueries())

      expect(await screen.findByRole('alert')).toHaveTextContent(
        `${subject} could not be refreshed; showing earlier data: Insufficient permissions`
      )
      expect(screen.queryByText('Unavailable')).not.toBeInTheDocument()
    }
  )

  it.each([
    ['users', UsersPage, '/users', 'Users'],
    ['organizations', OrganizationsPage, '/organizations', 'Organizations'],
    ['dashboard', DashboardPage, '/users', 'Dashboard'],
  ])(
    'keeps focus on the %s retry while it runs, then moves it to the page',
    async (_name, Page, path, title) => {
      let release: (response: Response) => void = () => {}
      let reads = 0
      server.use(
        http.get(apiUrl(path), ({ request }) => {
          // Discovery shares the organizations path: leave it to the default handler.
          if (new URL(request.url).searchParams.get('size') === '100') return undefined
          reads += 1
          if (reads === 1) return refused()
          return new Promise<Response>((resolve) => {
            release = resolve
          })
        })
      )
      const user = userEvent.setup()
      renderWithProviders(<Page />)
      await user.click(await screen.findByRole('button', { name: /^Retry / }))

      const pending = screen.getByRole('button', { name: /^Retrying/ })
      expect(pending).toHaveTextContent('Retrying...')
      expect(pending).toHaveAttribute('aria-disabled', 'true')
      expect(pending).toHaveFocus()
      await user.keyboard('{Enter}')
      await waitFor(() => expect(reads).toBe(2))
      await act(async () => release(refused()))

      const retry = await screen.findByRole('button', { name: /^Retry / })
      expect(retry).toBe(pending)
      expect(retry).toHaveFocus()

      await user.click(retry)
      await waitFor(() => expect(reads).toBe(3))
      await act(async () =>
        release(HttpResponse.json({ items: [], total: 0, page: 1, size: 1, pages: 0 }))
      )

      await waitFor(() =>
        expect(screen.queryByRole('button', { name: /^Retry/ })).not.toBeInTheDocument()
      )
      expect(screen.getByRole('heading', { name: title, level: 1 })).toHaveFocus()
    }
  )

  it('drops the block when the read recovers after a failed retry', async () => {
    let isRefused = true
    let reads = 0
    server.use(
      http.get(apiUrl('/users'), () => {
        reads += 1
        return isRefused ? refused() : undefined
      })
    )
    const user = userEvent.setup()
    const { queryClient } = renderWithProviders(<UsersPage />)
    await user.click(await screen.findByRole('button', { name: /^Retry / }))
    await waitFor(() => expect(reads).toBe(2))
    await screen.findByRole('button', { name: /^Retry / })

    isRefused = false
    await act(() => queryClient.invalidateQueries())

    expect(await screen.findByRole('table')).toBeVisible()
    expect(screen.queryByRole('button', { name: /^Retr/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('offers Retry again when the retried read is cancelled', async () => {
    let reads = 0
    server.use(
      http.get(apiUrl('/users'), () => {
        reads += 1
        return reads === 1 ? refused() : new Promise<Response>(() => {})
      })
    )
    const user = userEvent.setup()
    const { queryClient } = renderWithProviders(<UsersPage />)
    await user.click(await screen.findByRole('button', { name: /^Retry / }))
    await waitFor(() => expect(reads).toBe(2))

    await act(() => queryClient.cancelQueries())

    const retry = await screen.findByRole('button', { name: /^Retry / })
    expect(retry).not.toHaveAttribute('aria-disabled', 'true')
    await user.click(retry)
    await waitFor(() => expect(reads).toBe(3))
  })

  it('gates changes while the selected organization is disabled', async () => {
    const disabled = { ...organization, enabled: false, caller_role: 'owner' as const }
    const other = mockOrganizations[1]
    if (!other) throw new Error('Second seeded organization required')
    server.use(
      http.get(apiUrl('/organizations'), () =>
        HttpResponse.json({
          items: [disabled, { ...other, enabled: true }],
          total: 2,
          page: 1,
          size: 100,
          pages: 1,
        })
      )
    )
    const user = userEvent.setup()
    renderWithProviders(<OrganizationsPage />)

    expect(await screen.findByRole('table')).toHaveTextContent(`${disabled.name}Disabled`)
    const create = screen.getByRole('button', { name: 'Create Organization' })
    expect(create).toBeDisabled()
    expect(create).toHaveAccessibleDescription(/selected organization is disabled/i)
    for (const menu of screen.getAllByRole('button', { name: 'Open menu' })) {
      await user.click(menu)
      expect(screen.getByRole('menuitem', { name: 'View Details' })).toBeVisible()
      expect(screen.queryByRole('menuitem', { name: 'Edit' })).not.toBeInTheDocument()
      expect(screen.queryByRole('menuitem', { name: 'Delete' })).not.toBeInTheDocument()
      await user.keyboard('{Escape}')
    }
  })

  it('offers no Edit or Delete on a disabled row while an enabled organization is selected', async () => {
    const other = mockOrganizations[1]
    if (!other) throw new Error('Second seeded organization required')
    const enabled = { ...organization, enabled: true, caller_role: 'owner' as const }
    const disabled = { ...other, enabled: false, caller_role: 'owner' as const }
    server.use(
      http.get(apiUrl('/organizations'), () =>
        HttpResponse.json({ items: [enabled, disabled], total: 2, page: 1, size: 100, pages: 1 })
      )
    )
    const user = userEvent.setup()
    renderWithProviders(<OrganizationsPage />)
    await screen.findByRole('table')

    const openMenu = async (name: string) => {
      const row = screen.getByRole('row', { name: new RegExp(name) })
      await user.click(within(row).getByRole('button', { name: 'Open menu' }))
    }

    await openMenu(disabled.name)
    expect(screen.getByRole('menuitem', { name: 'View Details' })).toBeVisible()
    expect(screen.queryByRole('menuitem', { name: 'Edit' })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')

    await openMenu(enabled.name)
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeVisible()
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeVisible()
  })
})
