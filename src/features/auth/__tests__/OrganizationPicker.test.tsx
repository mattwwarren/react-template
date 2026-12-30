import { act, cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext } from '@/auth/AuthContext'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import { clearSelectedOrganization } from '@/lib/organization'
import { mockOrganizations } from '@/mocks/factories'
import { apiUrl } from '@/mocks/handlers/utils'
import { server } from '@/test/setup'
import {
  CONSENT_DISCARDED,
  DEV_USER,
  holdDisablePost,
  openAccountConfirmation,
  replaceSessionFromAnotherTab,
  signedInAuth,
} from '@/test/userMenu'
import { renderWithProviders } from '@/test/utils'
import { OrganizationPicker } from '../OrganizationPicker'

function CurrentPath(): React.ReactElement {
  return <p data-testid="current-path">{useLocation().pathname}</p>
}

describe('OrganizationPicker', () => {
  beforeEach(() => {
    cleanup()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: () => undefined,
    })
    Object.defineProperty(HTMLElement.prototype, 'hasPointerCapture', {
      configurable: true,
      value: () => false,
    })
    Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', {
      configurable: true,
      value: () => undefined,
    })
    Object.defineProperty(HTMLElement.prototype, 'releasePointerCapture', {
      configurable: true,
      value: () => undefined,
    })
    act(() => {
      resetMockAuth()
      createMockProvider().login()
      clearSelectedOrganization()
    })
  })

  afterEach(() => {
    cleanup()
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
    Reflect.deleteProperty(HTMLElement.prototype, 'hasPointerCapture')
    Reflect.deleteProperty(HTMLElement.prototype, 'setPointerCapture')
    Reflect.deleteProperty(HTMLElement.prototype, 'releasePointerCapture')
    resetMockAuth()
    clearSelectedOrganization()
  })

  it('keeps a lone disabled organization selectable for recovery instead of auto-selecting it', async () => {
    const user = userEvent.setup()
    const organization = mockOrganizations[0]
    if (!organization) throw new Error('Seeded organization required')
    const onSelect = vi.fn()
    server.use(
      http.get(apiUrl('/organizations'), () =>
        HttpResponse.json({
          items: [{ ...organization, enabled: false, caller_role: 'owner', users: [] }],
          page: 1,
          size: 100,
          total: 1,
          pages: 1,
        })
      )
    )
    renderWithProviders(<OrganizationPicker onSelect={onSelect} />)

    expect(await screen.findByRole('heading', { name: 'Select Organization' })).toBeVisible()
    expect(onSelect).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /Account menu/ })).toBeVisible()
    await user.click(screen.getByRole('combobox', { name: 'Select organization' }))
    const disabledChoice = await screen.findByText(`${organization.name} (Disabled)`)
    expect(disabledChoice).toBeVisible()
    expect(disabledChoice.closest('[role="option"]')).toHaveAttribute(
      'aria-label',
      `Select ${organization.name} (Disabled)`
    )
  })

  it('offers account access and navigates to login after disable from the no-organization welcome state', async () => {
    const user = userEvent.setup()
    server.use(
      http.get(apiUrl('/organizations'), () =>
        HttpResponse.json({ items: [], page: 1, size: 100, total: 0, pages: 0 })
      ),
      http.post(apiUrl('/users/me/disable'), () => new HttpResponse(null, { status: 204 }))
    )
    renderWithProviders(
      <Routes>
        <Route
          path="/callback"
          element={
            <>
              <CurrentPath />
              <OrganizationPicker onSelect={() => {}} />
            </>
          }
        />
        <Route path="/login" element={<CurrentPath />} />
      </Routes>,
      { routerProps: { initialEntries: ['/callback'] } }
    )

    expect(await screen.findByText('Welcome!')).toBeVisible()
    await user.click(screen.getByRole('button', { name: /Account menu/ }))
    await user.click(await screen.findByRole('menuitem', { name: 'Disable my account' }))
    await user.click(screen.getByRole('button', { name: 'Disable my account' }))

    await waitFor(() => expect(screen.getByTestId('current-path')).toHaveTextContent('/login'))
  })

  it('reads every discovery page and reports the chosen organization', async () => {
    const user = userEvent.setup()
    const [first, second] = mockOrganizations
    if (!first || !second) throw new Error('Seeded organizations required')
    server.use(
      http.get(apiUrl('/organizations'), ({ request }) => {
        const page = Number(new URL(request.url).searchParams.get('page'))
        const organization = page === 1 ? first : second
        return HttpResponse.json({
          items: [{ ...organization, enabled: true, caller_role: 'member' }],
          page,
          size: 100,
          total: 2,
          pages: 2,
        })
      })
    )
    const onSelect = vi.fn()
    renderWithProviders(<OrganizationPicker onSelect={onSelect} />)

    await user.click(await screen.findByRole('combobox', { name: 'Select organization' }))
    await user.click(await screen.findByRole('option', { name: second.name }))

    expect(onSelect).toHaveBeenCalledExactlyOnceWith(second.id)
  })

  it('keeps account access while discovery fails, then retries', async () => {
    const user = userEvent.setup()
    const organization = mockOrganizations[0]
    if (!organization) throw new Error('Seeded organization required')
    let fail = true
    server.use(
      http.get(apiUrl('/organizations'), () =>
        fail
          ? HttpResponse.json({ detail: 'Discovery was refused.' }, { status: 403 })
          : HttpResponse.json({
              items: [{ ...organization, enabled: true, caller_role: 'owner' }],
              page: 1,
              size: 100,
              total: 1,
              pages: 1,
            })
      )
    )
    const onSelect = vi.fn()
    renderWithProviders(<OrganizationPicker onSelect={onSelect} />)

    expect(await screen.findByText('Discovery was refused.')).toBeVisible()
    expect(screen.getByRole('button', { name: /Account menu/ })).toBeVisible()
    fail = false
    await user.click(screen.getByRole('button', { name: 'Retry' }))

    await waitFor(() => expect(onSelect).toHaveBeenCalledExactlyOnceWith(organization.id))
  })

  it.each([
    ['the organization select', 2, () => screen.getByRole('combobox', { name: /Select organiz/ })],
    ['the welcome title', 0, () => screen.getByText('Welcome!')],
    ['the selection notice', 1, () => screen.getByText(/^Selecting /).parentElement],
  ])('holds a retried failure with its focus, then moves to %s', async (_name, count, target) => {
    const user = userEvent.setup()
    let release: (response: Response) => void = () => {}
    let reads = 0
    server.use(
      http.get(apiUrl('/organizations'), () => {
        reads += 1
        if (reads === 1) return HttpResponse.json({ detail: 'First refusal.' }, { status: 403 })
        return new Promise<Response>((resolve) => {
          release = resolve
        })
      })
    )
    renderWithProviders(<OrganizationPicker onSelect={vi.fn()} />)
    expect(await screen.findByRole('alert')).toHaveTextContent('First refusal.')
    await user.click(screen.getByRole('button', { name: 'Retry' }))

    const pending = screen.getByRole('button', { name: 'Retrying...' })
    expect(pending).toHaveAttribute('aria-disabled', 'true')
    expect(pending).toHaveFocus()
    expect(screen.getByRole('alert')).toHaveTextContent('First refusal.')
    await waitFor(() => expect(reads).toBe(2))
    await act(async () =>
      release(HttpResponse.json({ detail: 'Second refusal.' }, { status: 403 }))
    )

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Second refusal.'))
    const retry = await screen.findByRole('button', { name: 'Retry' })
    expect(retry).toBe(pending)
    expect(retry).toHaveFocus()
    await user.click(retry)
    await waitFor(() => expect(reads).toBe(3))
    const items = mockOrganizations.slice(0, count).map((organization) => ({
      ...organization,
      enabled: true,
      caller_role: 'member',
    }))
    await act(async () =>
      release(HttpResponse.json({ items, total: count, page: 1, size: 100, pages: 1 }))
    )

    await waitFor(() => expect(target()).toHaveFocus())
  })

  async function openPickerConfirmation(user: ReturnType<typeof userEvent.setup>) {
    renderWithProviders(<OrganizationPicker onSelect={vi.fn()} />)
    await screen.findByRole('heading', { name: 'Select Organization' })
    await openAccountConfirmation(user)
    await screen.findByRole('alertdialog')
  }

  it('keeps the discarded-consent message when another account signs in', async () => {
    const user = userEvent.setup()
    await openPickerConfirmation(user)

    act(() => replaceSessionFromAnotherTab('replacement-actor'))

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(CONSENT_DISCARDED))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('keeps the replaced-account message when the account changes during the request', async () => {
    const user = userEvent.setup()
    const held = holdDisablePost()
    await openPickerConfirmation(user)
    await user.click(screen.getByRole('button', { name: 'Disable my account' }))
    await waitFor(() => expect(held.posts()).toBe(1))

    act(() => replaceSessionFromAnotherTab('replacement-actor'))
    await act(async () => held.release())

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('The confirmed account was disabled.')
    )
  })

  /** Keep the picker loading until the returned release is called. */
  function holdDiscovery(): () => void {
    let release: () => void = () => {}
    const discovery = new Promise<void>((resolve) => {
      release = resolve
    })
    // Returning nothing hands the read on to the default handler once released.
    server.use(http.get(apiUrl('/organizations'), () => discovery))
    return () => release()
  }

  it.each([
    ['is still open', false],
    ['is waiting for the identity check', true],
  ])('announces a confirmation that %s when discovery settles', async (_name, confirms) => {
    const user = userEvent.setup()
    const held = holdDisablePost()
    const releaseDiscovery = holdDiscovery()
    let answerCheck: (actorId: string) => void = () => {}
    const check = new Promise<string>((resolve) => {
      answerCheck = resolve
    })
    const readActorId = vi.fn(() => check)
    renderWithProviders(
      <AuthContext.Provider value={signedInAuth({ readActorId })}>
        <OrganizationPicker onSelect={vi.fn()} />
      </AuthContext.Provider>,
      { withAuth: false }
    )
    await openAccountConfirmation(user)
    if (confirms) {
      await user.click(screen.getByRole('button', { name: 'Disable my account' }))
      expect(readActorId).toHaveBeenCalledOnce()
    }

    await act(async () => releaseDiscovery())
    await screen.findByRole('heading', { name: 'Select Organization' })

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(CONSENT_DISCARDED))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    await act(async () => answerCheck(DEV_USER.id))
    expect(held.posts()).toBe(0)
  })

  it('says nothing when discovery settles with no confirmation open', async () => {
    const releaseDiscovery = holdDiscovery()
    renderWithProviders(<OrganizationPicker onSelect={vi.fn()} />)
    expect(screen.getByText('Loading organizations...')).toBeVisible()

    await act(async () => releaseDiscovery())
    await screen.findByRole('heading', { name: 'Select Organization' })

    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('shows the refusal when discovery settles while the request is out', async () => {
    const user = userEvent.setup()
    const explanation = 'Server refuses this account action.'
    const held = holdDisablePost(() => HttpResponse.json({ detail: explanation }, { status: 409 }))
    const releaseDiscovery = holdDiscovery()
    renderWithProviders(<OrganizationPicker onSelect={vi.fn()} />)
    expect(screen.getByText('Loading organizations...')).toBeVisible()

    await openAccountConfirmation(user)
    await user.click(screen.getByRole('button', { name: 'Disable my account' }))
    await waitFor(() => expect(held.posts()).toBe(1))
    // The loaded picker is a different tree, so the account menu is mounted again.
    await act(async () => releaseDiscovery())
    await screen.findByRole('heading', { name: 'Select Organization' })
    await act(async () => held.release())

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(explanation))
    expect(screen.getByRole('status')).not.toHaveTextContent(CONSENT_DISCARDED)
  })

  it('closes its own notice with Escape without closing the dialog, which would log out', async () => {
    const user = userEvent.setup()
    const onLogout = vi.fn()
    renderWithProviders(<OrganizationPicker onSelect={vi.fn()} onLogout={onLogout} />)
    await screen.findByRole('heading', { name: 'Select Organization' })
    await openAccountConfirmation(user)
    act(() => replaceSessionFromAnotherTab('replacement-actor'))
    // The picker reloads for the new account, then offers the dialog again.
    await screen.findByRole('heading', { name: 'Select Organization' })
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(CONSENT_DISCARDED))
    const account = screen.getByRole('button', { name: /Account menu/ })
    act(() => account.focus())
    expect(account).toHaveFocus()

    await user.keyboard('{Escape}')

    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    expect(screen.getByRole('heading', { name: 'Select Organization' })).toBeVisible()
    expect(onLogout).not.toHaveBeenCalled()
  })

  it.each([
    [
      'the organization select',
      () => screen.getByRole('combobox', { name: 'Select organization' }),
    ],
    ['the logout button', () => screen.getByRole('button', { name: 'Logout Instead' })],
  ])('takes Escape for its notice from %s, before the dialog', async (_name, target) => {
    const user = userEvent.setup()
    const onLogout = vi.fn()
    renderWithProviders(<OrganizationPicker onSelect={vi.fn()} onLogout={onLogout} />)
    await screen.findByRole('heading', { name: 'Select Organization' })
    await openAccountConfirmation(user)
    act(() => replaceSessionFromAnotherTab('replacement-actor'))
    await screen.findByRole('heading', { name: 'Select Organization' })
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(CONSENT_DISCARDED))
    act(() => target().focus())
    expect(target()).toHaveFocus()

    await user.keyboard('{Escape}')

    expect(onLogout).not.toHaveBeenCalled()
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    expect(target()).toHaveFocus()
  })
})
