import { act, cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext } from '@/auth/AuthContext'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import { writeSignOutAttempt } from '@/auth/signOutAttempt'
import { clearSelectedOrganization } from '@/lib/organization'
import { apiUrl } from '@/mocks/handlers/utils'
import { server } from '@/test/setup'
import {
  holdDisablePost,
  holdDiscovery,
  loneOrganization,
  openAccountConfirmation,
  replaceSessionFromAnotherTab,
  signedInAuth,
} from '@/test/userMenu'
import { renderWithProviders } from '@/test/utils'
import { OrganizationPicker } from '../OrganizationPicker'

type User = ReturnType<typeof userEvent.setup>

const EXPLANATION = 'Assign another enabled owner first.'
const refusal = () => HttpResponse.json({ detail: EXPLANATION }, { status: 409 })
const CLOSERS: Array<[string, (user: User) => Promise<void>]> = [
  ['Cancel', (user) => user.click(screen.getByRole('button', { name: 'Cancel' }))],
  ['Escape', (user) => user.keyboard('{Escape}')],
]

function renderPicker(onSelect: (id: string) => void) {
  return renderWithProviders(
    <Routes>
      <Route path="/" element={<OrganizationPicker onSelect={onSelect} />} />
      <Route path="/login" element={<p>Signed out</p>} />
    </Routes>
  )
}

/** Open the confirmation on the loading picker, before the lone organization arrives. */
async function openWhileLoading(user: User) {
  const organization = loneOrganization()
  const releaseDiscovery = holdDiscovery([organization])
  const onSelect = vi.fn()
  const view = renderPicker(onSelect)
  await openAccountConfirmation(user)
  const settleDiscovery = async () => {
    await act(async () => releaseDiscovery())
    await screen.findByText(`Selecting ${organization.name}...`)
  }
  return { id: organization.id, onSelect, view, settleDiscovery }
}

async function confirm(user: User) {
  await user.click(screen.getByRole('button', { name: 'Disable my account' }))
}

describe('OrganizationPicker auto-selection during self-disable', () => {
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
    writeSignOutAttempt(null)
  })

  it.each(CLOSERS)('waits for an open confirmation to be closed with %s', async (_name, close) => {
    const user = userEvent.setup()
    const { id, onSelect, settleDiscovery } = await openWhileLoading(user)

    await settleDiscovery()
    expect(screen.getByRole('alertdialog')).toBeVisible()
    expect(onSelect).not.toHaveBeenCalled()
    await close(user)

    await waitFor(() => expect(onSelect).toHaveBeenCalledExactlyOnceWith(id))
  })

  it.each(CLOSERS)('keeps a refusal on screen until it is closed with %s', async (_name, close) => {
    const user = userEvent.setup()
    const held = holdDisablePost(refusal)
    const { id, onSelect, settleDiscovery } = await openWhileLoading(user)
    await confirm(user)
    await waitFor(() => expect(held.posts()).toBe(1))

    await settleDiscovery()
    expect(onSelect).not.toHaveBeenCalled()
    await act(async () => held.release())
    expect(await screen.findByRole('alert')).toHaveTextContent(EXPLANATION)
    expect(onSelect).not.toHaveBeenCalled()
    await close(user)

    await waitFor(() => expect(onSelect).toHaveBeenCalledExactlyOnceWith(id))
    expect(held.posts()).toBe(1)
  })

  it('signs out after a disable that was still unanswered when discovery settled', async () => {
    const user = userEvent.setup()
    const held = holdDisablePost()
    const { onSelect, settleDiscovery } = await openWhileLoading(user)
    await confirm(user)
    await waitFor(() => expect(held.posts()).toBe(1))

    await settleDiscovery()
    expect(onSelect).not.toHaveBeenCalled()
    await act(async () => held.release())

    expect(await screen.findByText('Signed out')).toBeVisible()
    expect(onSelect).not.toHaveBeenCalled()
    expect(held.posts()).toBe(1)
  })

  it('does not select while a slow sign-out follows the disable', async () => {
    const user = userEvent.setup()
    const organization = loneOrganization()
    const releaseDiscovery = holdDiscovery([organization])
    const held = holdDisablePost()
    const logout = vi.fn(() => new Promise<void>(() => {}))
    const onSelect = vi.fn()
    renderWithProviders(
      <AuthContext.Provider value={signedInAuth({ logout })}>
        <OrganizationPicker onSelect={onSelect} />
      </AuthContext.Provider>,
      { withAuth: false }
    )
    await openAccountConfirmation(user)
    await confirm(user)
    await waitFor(() => expect(held.posts()).toBe(1))
    await act(async () => releaseDiscovery())
    await screen.findByText(`Selecting ${organization.name}...`)
    // A disabled account is refused discovery from here on.
    let refusedReads = 0
    server.use(
      http.get(apiUrl('/organizations'), () => {
        refusedReads += 1
        return HttpResponse.json({ detail: 'User is disabled.' }, { status: 401 })
      })
    )

    await act(async () => held.release())

    await waitFor(() => expect(refusedReads).toBeGreaterThan(0))
    expect(logout).toHaveBeenCalledOnce()
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('selects once a session change discards the confirmation', async () => {
    const user = userEvent.setup()
    const { id, onSelect, settleDiscovery } = await openWhileLoading(user)
    await settleDiscovery()
    expect(onSelect).not.toHaveBeenCalled()

    act(() => replaceSessionFromAnotherTab('replacement-actor'))

    await waitFor(() => expect(onSelect).toHaveBeenCalledExactlyOnceWith(id))
  })

  it('does not hold the next picker after an open confirmation is unmounted', async () => {
    const user = userEvent.setup()
    const { id, view, settleDiscovery } = await openWhileLoading(user)
    await settleDiscovery()
    view.unmount()

    const onSelect = vi.fn()
    renderPicker(onSelect)

    await waitFor(() => expect(onSelect).toHaveBeenCalledExactlyOnceWith(id))
  })

  it('holds for an unanswered request after its menu is gone, until it is refused', async () => {
    const user = userEvent.setup()
    const held = holdDisablePost(refusal)
    const { id, view, settleDiscovery } = await openWhileLoading(user)
    await confirm(user)
    await waitFor(() => expect(held.posts()).toBe(1))
    view.unmount()

    const onSelect = vi.fn()
    renderPicker(onSelect)
    await settleDiscovery()
    expect(onSelect).not.toHaveBeenCalled()
    await act(async () => held.release())

    await waitFor(() => expect(onSelect).toHaveBeenCalledExactlyOnceWith(id))
  })
})
