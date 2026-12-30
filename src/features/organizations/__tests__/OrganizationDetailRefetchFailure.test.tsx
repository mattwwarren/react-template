import { QueryClient } from '@tanstack/react-query'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { Route, Routes } from 'react-router-dom'
import { toast } from 'sonner'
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

async function rename(to: string) {
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: to } })
  fireEvent.click(screen.getByRole('button', { name: 'Update Organization' }))
}

describe('OrganizationDetailPage when a refetch fails', () => {
  beforeEach(() => {
    cleanup()
    vi.clearAllMocks()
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

  const quickRetries = () =>
    new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } })

  /** Serve detail until the test breaks the read. */
  function breakableDetail() {
    let isBroken = false
    server.use(
      http.get(apiUrl('/organizations/:id'), () =>
        isBroken
          ? HttpResponse.json({ detail: 'Detail read failed.' }, { status: 500 })
          : HttpResponse.json(OWNER)
      )
    )
    return (broken: boolean) => {
      isBroken = broken
    }
  }

  const heading = () => screen.getByRole('heading', { name: organization.name, level: 1 })

  it('reports a saved rename and keeps the page when the follow-up read fails', async () => {
    const setBroken = breakableDetail()
    server.use(
      http.patch(apiUrl('/organizations/:id'), () => {
        setBroken(true)
        return HttpResponse.json(OWNER)
      })
    )
    renderDetails(quickRetries())

    await rename('Renamed Organization')

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Organization updated successfully', undefined)
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Organization details could not be refreshed; showing earlier data: Detail read failed.'
    )
    expect(screen.getByRole('button', { name: 'Disable organization' })).toHaveAttribute(
      'aria-disabled',
      'true'
    )
    expect(screen.getByRole('button', { name: 'Edit' })).toBeVisible()
  })

  it('keeps the dialog and the typed name when the save and the read both fail', async () => {
    const setBroken = breakableDetail()
    server.use(
      http.patch(apiUrl('/organizations/:id'), () => {
        setBroken(true)
        return HttpResponse.json({ detail: 'Save failed.' }, { status: 500 })
      })
    )
    renderDetails(quickRetries())

    await rename('Renamed Organization')

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Save failed.', undefined))
    expect(screen.getByRole('textbox')).toHaveValue('Renamed Organization')
  })

  it('withdraws an open disable confirmation and recovers on retry', async () => {
    const setBroken = breakableDetail()
    const user = userEvent.setup()
    const { queryClient } = renderDetails(quickRetries())
    await user.click(await screen.findByRole('button', { name: 'Disable organization' }))

    setBroken(true)
    await act(() => queryClient.invalidateQueries())

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    // Only the read failed: nothing says the role or the organization changed.
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    setBroken(false)
    await user.click(screen.getByRole('button', { name: /^Retry/ }))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    expect(heading()).toHaveFocus()
    expect(screen.getByRole('button', { name: 'Disable organization' })).not.toHaveAttribute(
      'aria-disabled',
      'true'
    )
  })

  it.each([
    [401, 'Disable organization', true],
    [403, 'Disable organization', true],
    [404, 'Disable organization', true],
    [403, 'Re-enable organization', false],
  ])('withdraws the access action after a %i detail read: %s', async (status, name, enabled) => {
    let isDenied = false
    server.use(
      http.get(apiUrl('/organizations/:id'), () =>
        isDenied
          ? HttpResponse.json({ detail: 'Detail read denied.' }, { status })
          : HttpResponse.json({ ...OWNER, enabled })
      )
    )
    const { queryClient } = renderDetails(quickRetries())
    const action = await screen.findByRole('button', { name })
    act(() => action.focus())

    isDenied = true
    await act(() => queryClient.invalidateQueries())

    await waitFor(() => expect(screen.queryByRole('button', { name })).not.toBeInTheDocument())
    expect(heading()).toHaveFocus()
    expect(screen.getByRole('alert')).toHaveTextContent('Detail read denied.')

    isDenied = false
    fireEvent.click(screen.getByRole('button', { name: /^Retry/ }))
    expect(await screen.findByRole('button', { name })).toBeVisible()
  })

  it('moves focus to the heading when a denied read closes an open confirmation', async () => {
    let isDenied = false
    server.use(
      http.get(apiUrl('/organizations/:id'), () =>
        isDenied
          ? HttpResponse.json({ detail: 'Detail read denied.' }, { status: 403 })
          : HttpResponse.json(OWNER)
      )
    )
    const user = userEvent.setup()
    const { queryClient } = renderDetails(quickRetries())
    await user.click(await screen.findByRole('button', { name: 'Disable organization' }))

    isDenied = true
    await act(() => queryClient.invalidateQueries())

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    await waitFor(() => expect(heading()).toHaveFocus())
    expect(screen.queryByRole('button', { name: 'Disable organization' })).not.toBeInTheDocument()
  })

  it('leaves focus where it is when a denied read withdraws an action without it', async () => {
    let isDenied = false
    server.use(
      http.get(apiUrl('/organizations/:id'), () =>
        isDenied
          ? HttpResponse.json({ detail: 'Detail read denied.' }, { status: 403 })
          : HttpResponse.json(OWNER)
      )
    )
    const { queryClient } = renderDetails(quickRetries())
    await screen.findByRole('button', { name: 'Disable organization' })
    const edit = screen.getByRole('button', { name: 'Edit' })
    act(() => edit.focus())

    isDenied = true
    await act(() => queryClient.invalidateQueries())

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Disable organization' })).not.toBeInTheDocument()
    )
    expect(edit).toHaveFocus()
  })

  it('keeps the unselected view when the list refetch fails', async () => {
    act(() => clearSelectedOrganization())
    const { queryClient } = renderDetails(quickRetries())
    await screen.findByRole('button', { name: 'Select organization' })

    server.use(
      http.get(apiUrl('/organizations'), () =>
        HttpResponse.json({ detail: 'List read failed.' }, { status: 500 })
      )
    )
    await act(() => queryClient.invalidateQueries())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Organization list could not be refreshed; showing earlier data: List read failed.'
    )
    expect(screen.getByRole('button', { name: 'Select organization' })).toBeVisible()
  })
})
