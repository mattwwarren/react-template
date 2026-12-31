import { act, cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse } from 'msw'
import { Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import { clearSelectedOrganization } from '@/lib/organization'
import { mockOrganizations } from '@/mocks/factories'
import { stubSelectPointerApis } from '@/test/radix'
import { holdDisablePost, holdDiscovery, openAccountConfirmation } from '@/test/userMenu'
import { renderWithProviders } from '@/test/utils'
import { OrganizationPicker } from '../OrganizationPicker'

type User = ReturnType<typeof userEvent.setup>

const EXPLANATION = 'Assign another enabled owner first.'
const PAUSED = 'Organization selection is paused until the account disable is finished.'
let restorePointerApis: () => void = () => {}

/** Confirm on the loading picker, then let two organizations arrive while the POST is out. */
async function confirmThenArrive(user: User, response?: () => Response) {
  const [first, second] = mockOrganizations
  if (!first || !second) throw new Error('Two seeded organizations required')
  const releaseDiscovery = holdDiscovery(
    [first, second].map((organization) => ({
      ...organization,
      enabled: true,
      caller_role: 'member',
    }))
  )
  const held = holdDisablePost(response)
  const onSelect = vi.fn()
  renderWithProviders(
    <Routes>
      <Route path="/" element={<OrganizationPicker onSelect={onSelect} />} />
      <Route path="/login" element={<p>Signed out</p>} />
    </Routes>
  )
  await openAccountConfirmation(user)
  await user.click(screen.getByRole('button', { name: 'Disable my account' }))
  await waitFor(() => expect(held.posts()).toBe(1))
  await act(async () => releaseDiscovery())
  const select = await screen.findByRole('combobox', { name: 'Select organization' })
  return { held, onSelect, select, second }
}

/** Do everything a person would to pick an organization, however far that gets. */
async function trySelecting(user: User, name: string): Promise<void> {
  await user.click(screen.getByRole('combobox', { name: 'Select organization' }))
  const option = screen.queryByRole('option', { name })
  if (option) await user.click(option)
}

describe('OrganizationPicker selection during self-disable', () => {
  beforeEach(() => {
    cleanup()
    restorePointerApis = stubSelectPointerApis()
    act(() => {
      resetMockAuth()
      createMockProvider().login()
      clearSelectedOrganization()
    })
  })

  afterEach(() => {
    cleanup()
    restorePointerApis()
    resetMockAuth()
    clearSelectedOrganization()
  })

  it('pauses selection until the request is refused, then shows why and allows it', async () => {
    const user = userEvent.setup()
    const { held, onSelect, select, second } = await confirmThenArrive(user, () =>
      HttpResponse.json({ detail: EXPLANATION }, { status: 409 })
    )

    expect(select).toBeDisabled()
    await waitFor(() => expect(screen.getByText(PAUSED)).toHaveAttribute('role', 'status'))
    await trySelecting(user, second.name)
    expect(onSelect).not.toHaveBeenCalled()

    await act(async () => held.release())

    await waitFor(() => expect(screen.getByText(EXPLANATION)).toBeVisible())
    await waitFor(() => expect(select).toBeEnabled())
    expect(screen.queryByText(PAUSED)).not.toBeInTheDocument()
    // The message stays unread: a selection the person makes does not wait for it.
    await trySelecting(user, second.name)
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(second.id)
    expect(held.posts()).toBe(1)
  })

  it('signs out when the unanswered request succeeds, with nothing selected', async () => {
    const user = userEvent.setup()
    const { held, onSelect, second } = await confirmThenArrive(user)
    await trySelecting(user, second.name)
    expect(onSelect).not.toHaveBeenCalled()

    await act(async () => held.release())

    expect(await screen.findByText('Signed out')).toBeVisible()
    expect(onSelect).not.toHaveBeenCalled()
    expect(held.posts()).toBe(1)
  })
})
