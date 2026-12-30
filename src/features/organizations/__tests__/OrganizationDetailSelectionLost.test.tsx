import { QueryClient } from '@tanstack/react-query'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import { clearSelectedOrganization, setSelectedOrganization } from '@/lib/organization'
import { mockOrganizations } from '@/mocks/factories'
import { apiUrl } from '@/mocks/handlers/utils'
import { server } from '@/test/setup'
import { renderWithProviders } from '@/test/utils'
import { OrganizationDetailPage } from '../OrganizationDetailPage'

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), promise: vi.fn() },
}))

const organization = mockOrganizations[0]
if (!organization) throw new Error('Seeded organization required')

const OWNER = { ...organization, enabled: true, caller_role: 'owner' as const }

function renderDetails() {
  return renderWithProviders(
    <Routes>
      <Route path="/organizations/:id" element={<OrganizationDetailPage />} />
    </Routes>,
    {
      routerProps: { initialEntries: [`/organizations/${organization?.id}`] },
      queryClient: new QueryClient({
        defaultOptions: { queries: { retry: false, retryDelay: 0 } },
      }),
    }
  )
}

/** How the detail read answers; a test changes it to lose access or to break the read. */
let detail: 'served' | 'failed' | 'denied' = 'served'
let enabled = true

const title = (name: string) => screen.findByRole('heading', { name, level: 1 })

describe('OrganizationDetailPage when the selection is lost under it', () => {
  beforeEach(() => {
    cleanup()
    detail = 'served'
    enabled = true
    act(() => {
      resetMockAuth()
      createMockProvider().login()
      setSelectedOrganization(organization.id)
    })
    server.use(
      http.get(apiUrl('/organizations/:id'), () => {
        if (detail === 'served') return HttpResponse.json({ ...OWNER, enabled })
        return detail === 'failed'
          ? HttpResponse.json({ detail: 'Detail read failed.' }, { status: 500 })
          : HttpResponse.json({ detail: 'Organization access denied' }, { status: 403 })
      })
    )
  })

  afterEach(() => {
    cleanup()
    resetMockAuth()
    clearSelectedOrganization()
  })

  it.each([
    ['Disable organization', true],
    ['Re-enable organization', false],
    ['Edit', true],
  ])('moves focus from a removed %s button to the heading', async (name, isEnabled) => {
    enabled = isEnabled
    const { queryClient } = renderDetails()
    const action = await screen.findByRole('button', { name })
    act(() => action.focus())

    detail = 'denied'
    await act(() => queryClient.invalidateQueries())

    const heading = await title('Organization details')
    await waitFor(() => expect(heading).toHaveFocus())
  })

  it('moves focus to the heading when a denied retry removes its button', async () => {
    const { queryClient } = renderDetails()
    await screen.findByRole('button', { name: 'Disable organization' })
    detail = 'failed'
    await act(() => queryClient.invalidateQueries())
    const retry = await screen.findByRole('button', { name: /^Retry/ })
    act(() => retry.focus())

    detail = 'denied'
    fireEvent.click(retry)

    const heading = await title('Organization details')
    await waitFor(() => expect(heading).toHaveFocus())
  })

  it('moves focus to the heading of the not-found view that replaces the detail', async () => {
    const { queryClient } = renderDetails()
    const action = await screen.findByRole('button', { name: 'Edit' })
    act(() => action.focus())

    detail = 'denied'
    server.use(
      http.get(apiUrl('/organizations'), () =>
        HttpResponse.json({ items: [], total: 0, page: 1, size: 100, pages: 0 })
      )
    )
    await act(() => queryClient.invalidateQueries())

    const heading = await title('Organization not found')
    await waitFor(() => expect(heading).toHaveFocus())
  })

  it('moves focus to the heading when the list read fails too', async () => {
    const { queryClient } = renderDetails()
    const action = await screen.findByRole('button', { name: 'Edit' })
    act(() => action.focus())

    detail = 'denied'
    server.use(
      http.get(apiUrl('/organizations'), () =>
        HttpResponse.json({ detail: 'List read failed.' }, { status: 500 })
      )
    )
    await act(() => queryClient.invalidateQueries())

    const heading = await title('Organization details unavailable')
    await waitFor(() => expect(heading).toHaveFocus())
  })

  it('leaves focus alone on the first load of an unselected organization', async () => {
    act(() => clearSelectedOrganization())
    renderDetails()

    await title('Organization details')

    expect(document.body).toHaveFocus()
  })
})
