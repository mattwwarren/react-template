import { QueryClient } from '@tanstack/react-query'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, HttpResponse, http } from 'msw'
import { Route, Routes } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { organizationsApi } from '@/api/organizations'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import {
  clearSelectedOrganization,
  getSelectedOrganization,
  setSelectedOrganization,
} from '@/lib/organization'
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

/** Serve detail slowly after the first read, as a real network would on a refetch. */
function slowDetail(body: () => object = () => OWNER) {
  let reads = 0
  return http.get(apiUrl('/organizations/:id'), async () => {
    reads += 1
    if (reads > 1) await delay(50)
    return HttpResponse.json(body())
  })
}

async function rename(to: string) {
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: to } })
  fireEvent.click(screen.getByRole('button', { name: 'Update Organization' }))
}

describe('OrganizationDetailPage during refetches', () => {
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

  it('closes the rename dialog and reports success while authority is re-read', async () => {
    let name = OWNER.name
    server.use(
      slowDetail(() => ({ ...OWNER, name })),
      http.patch(apiUrl('/organizations/:id'), async () => {
        await delay(50)
        name = 'Renamed Organization'
        return HttpResponse.json({ ...OWNER, name })
      })
    )
    renderDetails()

    await rename('Renamed Organization')

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Organization updated successfully', undefined)
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('keeps the rename dialog and reports the error when the save is refused', async () => {
    server.use(
      slowDetail(),
      http.patch(apiUrl('/organizations/:id'), async () => {
        await delay(50)
        return HttpResponse.json({ detail: 'Name is taken.' }, { status: 409 })
      })
    )
    renderDetails()

    await rename('Renamed Organization')

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Name is taken.', undefined))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('moves focus to the replacement action after disable and after re-enable', async () => {
    const user = userEvent.setup()
    renderDetails()

    await user.click(await screen.findByRole('button', { name: 'Disable organization' }))
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Disable organization' })
    )
    const reenable = await screen.findByRole('button', { name: 'Re-enable organization' })
    await waitFor(() => expect(reenable).toHaveFocus())
    expect(screen.queryByText(/owner access changed/)).not.toBeInTheDocument()

    await user.keyboard('{Enter}')
    const disable = await screen.findByRole('button', { name: 'Disable organization' })
    await waitFor(() => expect(disable).toHaveFocus())
  })

  it('keeps the page mounted and only the owner controls inert during a re-read', async () => {
    let posts = 0
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let reads = 0
    server.use(
      http.get(apiUrl('/organizations/:id'), async () => {
        reads += 1
        if (reads > 1) await held
        return HttpResponse.json(OWNER)
      }),
      http.post(apiUrl('/organizations/:id/disable'), () => {
        posts += 1
        return new HttpResponse(null, { status: 204 })
      })
    )
    const { queryClient } = renderDetails()
    const action = await screen.findByRole('button', { name: 'Disable organization' })

    act(() => {
      void queryClient.invalidateQueries()
    })
    await waitFor(() => expect(action).toHaveAttribute('aria-disabled', 'true'))
    fireEvent.click(action)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Edit' })).toBeEnabled()
    expect(posts).toBe(0)
    await act(async () => release())
    await waitFor(() => expect(action).not.toHaveAttribute('aria-disabled', 'true'))
  })

  it('waits for a fresh read before offering owner actions from a cached role', async () => {
    server.use(http.get(apiUrl('/organizations/:id'), () => HttpResponse.json(OWNER)))
    // The app keeps reads fresh for five minutes; the role must not be one of them.
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 5 * 60 * 1000 } },
    })
    const first = renderDetails(queryClient)
    await screen.findByRole('button', { name: 'Disable organization' })
    first.unmount()

    server.use(
      http.get(apiUrl('/organizations/:id'), async () => {
        await delay(50)
        return HttpResponse.json({ ...OWNER, caller_role: 'member' })
      })
    )
    renderDetails(queryClient)

    expect(screen.queryByRole('button', { name: 'Disable organization' })).not.toBeInTheDocument()
    await screen.findByRole('heading', { name: organization.name })
    expect(screen.queryByRole('button', { name: 'Disable organization' })).not.toBeInTheDocument()
  })

  it('keeps the refusal explanation when the refusal also clears the selection', async () => {
    const explanation = 'Insufficient organization permissions.'
    server.use(
      http.post(apiUrl('/organizations/:id/disable'), () =>
        HttpResponse.json({ detail: explanation }, { status: 403 })
      )
    )
    const user = userEvent.setup()
    renderDetails()

    await user.click(await screen.findByRole('button', { name: 'Disable organization' }))
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Disable organization' })
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(explanation)
    await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus())
    expect(getSelectedOrganization()).toBeNull()
    expect(toast.error).toHaveBeenCalledWith(explanation, undefined)
  })

  it('explains a refused re-enable that also clears the selection', async () => {
    await organizationsApi.disable(organization.id)
    const explanation = 'Insufficient organization permissions.'
    server.use(
      http.post(apiUrl('/organizations/:id/enable'), () =>
        HttpResponse.json({ detail: explanation }, { status: 403 })
      )
    )
    const user = userEvent.setup()
    renderDetails()

    await user.click(await screen.findByRole('button', { name: 'Re-enable organization' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(explanation)
    await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus())
    expect(getSelectedOrganization()).toBeNull()
  })

  it('opens a fresh confirmation without the previous attempt error', async () => {
    server.use(
      http.post(apiUrl('/organizations/:id/disable'), () =>
        HttpResponse.json({ detail: 'Try again later.' }, { status: 409 })
      )
    )
    const user = userEvent.setup()
    renderDetails()

    await user.click(await screen.findByRole('button', { name: 'Disable organization' }))
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Disable organization' })
    )
    expect(await within(screen.getByRole('alertdialog')).findByRole('alert')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.click(await screen.findByRole('button', { name: 'Disable organization' }))

    expect(within(screen.getByRole('alertdialog')).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('does not carry a refusal over to a later view', async () => {
    server.use(
      http.post(apiUrl('/organizations/:id/disable'), () =>
        HttpResponse.json({ detail: 'Try again later.' }, { status: 409 })
      )
    )
    const user = userEvent.setup()
    renderDetails()
    await user.click(await screen.findByRole('button', { name: 'Disable organization' }))
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Disable organization' })
    )
    await within(screen.getByRole('alertdialog')).findByRole('alert')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    act(() => clearSelectedOrganization())

    expect(await screen.findByRole('button', { name: 'Select organization' })).toBeVisible()
    expect(screen.queryByText('Try again later.')).not.toBeInTheDocument()
  })
})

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
    expect(screen.getByRole('alert')).toHaveTextContent('Detail read failed.')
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

    expect(await screen.findByRole('alert')).toHaveTextContent('List read failed.')
    expect(screen.getByRole('button', { name: 'Select organization' })).toBeVisible()
  })
})
