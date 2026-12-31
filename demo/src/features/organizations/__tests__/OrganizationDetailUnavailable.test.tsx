import { QueryClient } from '@tanstack/react-query'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import { clearSelectedOrganization, setSelectedOrganization } from '@/lib/organization'
import { mockOrganizations } from '@/mocks/factories'
import { apiUrl } from '@/mocks/handlers/utils'
import { server } from '@/test/setup'
import { renderWithProviders } from '@/test/utils'
import { OrganizationDetailPage } from '../OrganizationDetailPage'

const organization = mockOrganizations[0]
if (!organization) throw new Error('Seeded organization required')

const OWNER = { ...organization, enabled: true, caller_role: 'owner' as const }

const refused = (detail: string) => HttpResponse.json({ detail }, { status: 403 })

function renderDetails(queryClient?: QueryClient) {
  return renderWithProviders(
    <Routes>
      <Route path="/organizations/:id" element={<OrganizationDetailPage />} />
    </Routes>,
    {
      routerProps: { initialEntries: [`/organizations/${organization?.id}`] },
      ...(queryClient ? { queryClient } : {}),
    }
  )
}

/** The first read of `path` is refused; later ones wait for the test to answer them. */
function refusedThenHeld(path: string) {
  let reads = 0
  let release: (response: Response) => void = () => {}
  server.use(
    http.get(apiUrl(path), () => {
      reads += 1
      if (reads === 1) return refused('First refusal.')
      return new Promise<Response>((resolve) => {
        release = resolve
      })
    })
  )
  return {
    reads: () => reads,
    answer: (response: Response) => act(async () => release(response)),
  }
}

describe('OrganizationDetailPage without a readable organization', () => {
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

  it('keeps the focused retry of a failed first read, then moves focus to the heading', async () => {
    const detail = refusedThenHeld('/organizations/:id')
    const user = userEvent.setup()
    renderDetails()
    await user.click(await screen.findByRole('button', { name: 'Retry' }))

    const pending = screen.getByRole('button', { name: 'Retrying...' })
    expect(pending).toHaveAttribute('aria-disabled', 'true')
    expect(pending).toHaveFocus()
    expect(screen.getByRole('alert')).toHaveTextContent('First refusal.')
    await waitFor(() => expect(detail.reads()).toBe(2))
    await detail.answer(refused('Second refusal.'))

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Second refusal.'))
    const retry = await screen.findByRole('button', { name: 'Retry' })
    expect(retry).toBe(pending)
    expect(retry).toHaveFocus()

    await user.click(retry)
    await waitFor(() => expect(detail.reads()).toBe(3))
    await detail.answer(HttpResponse.json(OWNER))

    const heading = await screen.findByRole('heading', { name: organization.name, level: 1 })
    await waitFor(() => expect(heading).toHaveFocus())
  })

  it('reports a failed list read, not a missing organization, when the cache omits it', async () => {
    act(() => clearSelectedOrganization())
    let answer: () => Response = () =>
      HttpResponse.json({ items: [], total: 0, page: 1, size: 100, pages: 0 })
    server.use(http.get(apiUrl('/organizations'), () => answer()))
    const user = userEvent.setup()
    const { queryClient } = renderDetails(
      new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } })
    )
    await screen.findByRole('heading', { name: 'Organization not found' })

    answer = () => refused('List read failed.')
    await act(() => queryClient.invalidateQueries())

    expect(await screen.findByRole('alert')).toHaveTextContent('List read failed.')
    expect(
      screen.queryByRole('heading', { name: 'Organization not found' })
    ).not.toBeInTheDocument()

    answer = () => HttpResponse.json({ items: [OWNER], total: 1, page: 1, size: 100, pages: 1 })
    await user.click(screen.getByRole('button', { name: 'Retry' }))

    const heading = await screen.findByRole('heading', { name: 'Organization details', level: 1 })
    await waitFor(() => expect(heading).toHaveFocus())
  })
})
