import { act, cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import {
  clearSelectedOrganization,
  getSelectedOrganization,
  setSelectedOrganization,
} from '@/lib/organization'
import { mockOrganizations } from '@/mocks/factories'
import { apiUrl } from '@/mocks/handlers/utils'
import { server } from '@/test/setup'
import {
  CONSENT_DISCARDED,
  DEV_USER,
  holdDisablePost,
  openAccountConfirmation,
  renderMenu,
} from '@/test/userMenu'

function confirmButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Disable my account' })
}

function selectSeededOrganization(): string {
  const organization = mockOrganizations[0]
  if (!organization) throw new Error('Seeded organization required')
  act(() => setSelectedOrganization(organization.id))
  return organization.id
}

/** Refused consent sends nothing, signs nobody out and cleans up nothing. */
async function expectDiscarded(posts: () => number, logout: () => void, selected: string) {
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(CONSENT_DISCARDED))
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  expect(posts()).toBe(0)
  expect(logout).not.toHaveBeenCalled()
  expect(getSelectedOrganization()).toBe(selected)
}

/** An identity check whose first call answers only when the test releases it. */
function holdFirstCheck() {
  let checks = 0
  let release: () => void = () => {}
  const first = new Promise<string | null>((resolve) => {
    release = () => resolve(DEV_USER.id)
  })
  const readActorId = (): Promise<string | null> => {
    checks += 1
    return checks === 1 ? first : Promise.resolve(DEV_USER.id)
  }
  return { readActorId, release: () => release() }
}

describe('UserMenu account disable consent', () => {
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

  it('submits a reopened confirmation while a cancelled check is still running', async () => {
    const user = userEvent.setup()
    const request = holdDisablePost()
    const check = holdFirstCheck()
    const logout = vi.fn()
    renderMenu({ readActorId: check.readActorId, logout })

    await openAccountConfirmation(user)
    await user.click(confirmButton())
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await openAccountConfirmation(user)
    await user.click(confirmButton())

    await waitFor(() => expect(request.posts()).toBe(1))
    // The cancelled check answers late: the request now in flight keeps its own state.
    await act(async () => check.release())
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(request.posts()).toBe(1)

    await act(async () => request.release())
    await waitFor(() => expect(logout).toHaveBeenCalledExactlyOnceWith(DEV_USER.id))
    expect(request.posts()).toBe(1)
  })

  it.each([
    ['another actor', () => Promise.resolve<string | null>('replacement-actor')],
    ['a signed-out state', () => Promise.resolve(null)],
    ['a failed check', () => Promise.reject<string | null>(new Error('unavailable'))],
  ])('sends nothing when submission finds %s', async (_label, reader) => {
    const user = userEvent.setup()
    const request = holdDisablePost()
    const logout = vi.fn()
    const selected = selectSeededOrganization()
    renderMenu({ readActorId: reader, logout })

    await openAccountConfirmation(user)
    await user.click(confirmButton())

    await expectDiscarded(request.posts, logout, selected)
  })

  it('discards consent when a return to the page finds a different actor', async () => {
    const user = userEvent.setup()
    const request = holdDisablePost()
    const logout = vi.fn()
    const selected = selectSeededOrganization()
    renderMenu({ readActorId: () => Promise.resolve('replacement-actor'), logout })

    await openAccountConfirmation(user)
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })

    await expectDiscarded(request.posts, logout, selected)
  })

  it('does not submit when the identity check finishes after cancellation', async () => {
    const user = userEvent.setup()
    const request = holdDisablePost()
    const check = holdFirstCheck()
    const logout = vi.fn()
    const selected = selectSeededOrganization()
    renderMenu({ readActorId: check.readActorId, logout })

    await openAccountConfirmation(user)
    await user.click(confirmButton())
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await act(async () => check.release())

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(request.posts()).toBe(0)
    expect(logout).not.toHaveBeenCalled()
    expect(getSelectedOrganization()).toBe(selected)
  })

  it('keeps sign-in and the dialog after a server error', async () => {
    const user = userEvent.setup()
    server.use(
      http.post(apiUrl('/users/me/disable'), () =>
        HttpResponse.json({ detail: 'The account could not be disabled.' }, { status: 500 })
      )
    )
    const logout = vi.fn()
    const selected = selectSeededOrganization()
    renderMenu({ logout })

    await openAccountConfirmation(user)
    await user.click(confirmButton())

    expect(await screen.findByRole('alert')).toHaveTextContent('The account could not be disabled.')
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    expect(logout).not.toHaveBeenCalled()
    expect(getSelectedOrganization()).toBe(selected)
  })

  it('submits exactly once for an unchanged actor', async () => {
    const user = userEvent.setup()
    const request = holdDisablePost()
    renderMenu({})

    await openAccountConfirmation(user)
    await user.dblClick(confirmButton())

    await waitFor(() => expect(request.posts()).toBe(1))
  })
})
