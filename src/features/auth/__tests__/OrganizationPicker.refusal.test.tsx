import { act, cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext } from '@/auth/AuthContext'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import { clearSelectedOrganization } from '@/lib/organization'
import {
  CONSENT_DISCARDED,
  DEV_USER,
  holdDisablePost,
  holdDiscovery,
  openAccountConfirmation,
  replaceSessionFromAnotherTab,
  signedInAuth,
} from '@/test/userMenu'
import { renderWithProviders } from '@/test/utils'
import { OrganizationPicker } from '../OrganizationPicker'

type User = ReturnType<typeof userEvent.setup>

describe('OrganizationPicker refused self-disable', () => {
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

  const EXPLANATION = 'Assign another enabled owner first.'

  /** Confirm on the loading picker and have the server refuse it. */
  async function refuseWhileLoading(user: User, readActorId?: () => Promise<string>) {
    const held = holdDisablePost(() => HttpResponse.json({ detail: EXPLANATION }, { status: 409 }))
    const releaseDiscovery = holdDiscovery()
    const picker = <OrganizationPicker onSelect={vi.fn()} />
    if (readActorId) {
      const auth = signedInAuth({ readActorId })
      renderWithProviders(<AuthContext.Provider value={auth}>{picker}</AuthContext.Provider>, {
        withAuth: false,
      })
    } else renderWithProviders(picker)
    await openAccountConfirmation(user)
    await user.click(screen.getByRole('button', { name: 'Disable my account' }))
    await act(async () => held.release())
    expect(await screen.findByRole('alert')).toHaveTextContent(EXPLANATION)
    return { held, releaseDiscovery }
  }

  async function settlePicker(releaseDiscovery: () => void) {
    await act(async () => releaseDiscovery())
    await screen.findByRole('heading', { name: 'Select Organization' })
  }

  it('announces the refusal, not a session change, when discovery settles', async () => {
    const user = userEvent.setup()
    const { held, releaseDiscovery } = await refuseWhileLoading(user)

    await settlePicker(releaseDiscovery)

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(EXPLANATION))
    expect(screen.getByRole('status')).not.toHaveTextContent(CONSENT_DISCARDED)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(held.posts()).toBe(1)
  })

  it('still announces a session change that follows a refusal', async () => {
    const user = userEvent.setup()
    const { releaseDiscovery } = await refuseWhileLoading(user)

    act(() => replaceSessionFromAnotherTab('replacement-actor'))
    await settlePicker(releaseDiscovery)

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(CONSENT_DISCARDED))
    expect(screen.getByRole('status')).not.toHaveTextContent(EXPLANATION)
  })

  it.each([
    ['Cancel', (user: User) => user.click(screen.getByRole('button', { name: 'Cancel' }))],
    ['Escape', (user: User) => user.keyboard('{Escape}')],
  ])('leaves no notice after a refusal is closed with %s', async (_name, close) => {
    const user = userEvent.setup()
    const { releaseDiscovery } = await refuseWhileLoading(user)

    await close(user)
    await settlePicker(releaseDiscovery)

    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('drops an earlier refusal once confirm is pressed again', async () => {
    const user = userEvent.setup()
    const readActorId = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce(DEV_USER.id)
      .mockReturnValue(new Promise(() => {}))
    const { releaseDiscovery } = await refuseWhileLoading(user, readActorId)

    await user.click(screen.getByRole('button', { name: 'Disable my account' }))
    await settlePicker(releaseDiscovery)

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(CONSENT_DISCARDED))
    expect(screen.getByRole('status')).not.toHaveTextContent(EXPLANATION)
  })
})
