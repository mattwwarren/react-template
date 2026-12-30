import { act, cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import { clearSelectedOrganization } from '@/lib/organization'
import {
  CONSENT_DISCARDED,
  holdDisablePost,
  openAccountConfirmation,
  replaceSessionFromAnotherTab,
} from '@/test/userMenu'
import { renderWithProviders } from '@/test/utils'
import { UserMenu } from '../UserMenu'

async function submit(user: ReturnType<typeof userEvent.setup>, posts: () => number) {
  await openAccountConfirmation(user)
  await user.click(screen.getByRole('button', { name: 'Disable my account' }))
  await waitFor(() => expect(posts()).toBe(1))
}

async function expectSignedOut() {
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Account unavailable' })).toBeDisabled()
  )
  expect(localStorage.getItem('mock_auth_user')).toBeNull()
}

describe('UserMenu after the disable request is sent', () => {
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

  it('keeps the dialog through Cancel and Escape and signs out on 204', async () => {
    const user = userEvent.setup()
    const request = holdDisablePost()
    renderWithProviders(<UserMenu />)
    await submit(user, request.posts)

    const cancel = screen.getByRole('button', { name: 'Cancel' })
    expect(cancel).toHaveAttribute('aria-disabled', 'true')
    await user.click(cancel)
    await user.keyboard('{Escape}')
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    await act(async () => request.release())

    await expectSignedOut()
  })

  it('signs out when the session revision changes during the request', async () => {
    const user = userEvent.setup()
    const request = holdDisablePost()
    renderWithProviders(<UserMenu />)
    await submit(user, request.posts)

    act(() => {
      localStorage.setItem('auth_session_revision', 'in:changed-elsewhere')
      window.dispatchEvent(new StorageEvent('storage', { key: 'auth_session_revision' }))
      window.dispatchEvent(new Event('focus'))
    })
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    await act(async () => request.release())

    await expectSignedOut()
  })

  it('does not sign out an account that replaced the confirmed one', async () => {
    const user = userEvent.setup()
    const request = holdDisablePost()
    renderWithProviders(<UserMenu />)
    await submit(user, request.posts)

    act(() => replaceSessionFromAnotherTab('replacement-actor'))
    await act(async () => request.release())

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(screen.getByRole('status')).toHaveTextContent('The confirmed account was disabled.')
    expect(localStorage.getItem('mock_auth_user')).toContain('replacement-actor')
    expect(screen.getByRole('button', { name: /Account menu/ })).toBeEnabled()
  })

  it('keeps the refusal explanation when the session changed during a refused request', async () => {
    const user = userEvent.setup()
    const request = holdDisablePost(() =>
      HttpResponse.json({ detail: 'Server refuses this account action.' }, { status: 409 })
    )
    renderWithProviders(<UserMenu />)
    await submit(user, request.posts)

    act(() => replaceSessionFromAnotherTab('replacement-actor'))
    await act(async () => request.release())

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        `Server refuses this account action. ${CONSENT_DISCARDED}`
      )
    )
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })
})
