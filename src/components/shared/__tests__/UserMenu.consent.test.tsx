import { act, cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import { clearSelectedOrganization } from '@/lib/organization'
import { DEV_USER, holdDisablePost, openAccountConfirmation, renderMenu } from '@/test/userMenu'

function confirmButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Disable my account' })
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
})
