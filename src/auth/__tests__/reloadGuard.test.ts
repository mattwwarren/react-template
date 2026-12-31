import { afterEach, describe, expect, it, vi } from 'vitest'
import { holdForConsent } from '@/auth/consentHold'
import { writeConsentNotice } from '@/auth/consentNotice'
import {
  followSelectionAcrossTabs,
  readIsDisableInProgress,
  readIsDisableUnsettled,
} from '@/auth/reloadGuard'
import { type SignOutAttempt, writeSignOutAttempt } from '@/auth/signOutAttempt'

const KEY = 'selectedOrganizationId'

const PENDING: SignOutAttempt = {
  actorId: 'actor',
  accountDisabled: true,
  replaced: false,
  error: null,
  isPending: true,
  hidden: false,
  retried: false,
}
const DONE = { ...PENDING, isPending: false }
const FAILED = { ...DONE, error: 'Sign out could not be completed.' }

/** A change another tab made carries the storage area it happened in. */
function switchInAnotherTab(newValue = 'b', oldValue = 'a'): void {
  window.dispatchEvent(
    new StorageEvent('storage', { key: KEY, newValue, oldValue, storageArea: localStorage })
  )
}

/** The guard looks again after the task that changed the state. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

let stop: () => void = () => {}

function follow() {
  const reload = vi.fn()
  stop = followSelectionAcrossTabs(reload)
  return reload
}

afterEach(() => {
  stop()
  writeConsentNotice('')
  writeSignOutAttempt(null)
})

describe('self-disable reload guard', () => {
  it.each([
    ['nothing', () => writeSignOutAttempt(null), false, false],
    ['a pending sign-out after the disable', () => writeSignOutAttempt(PENDING), true, true],
    ['an unread sign-out failure', () => writeSignOutAttempt(FAILED), false, true],
    ['a dismissed failure', () => writeSignOutAttempt({ ...FAILED, hidden: true }), false, false],
    ['an unread account message', () => writeConsentNotice('Read me.'), false, true],
    [
      'an ordinary pending sign-out',
      () => writeSignOutAttempt({ ...PENDING, accountDisabled: false }),
      false,
      false,
    ],
  ])('reports %s', (_name, arrange, inProgress, unsettled) => {
    arrange()

    expect(readIsDisableInProgress()).toBe(inProgress)
    expect(readIsDisableUnsettled()).toBe(unsettled)
  })

  it('reports a held confirmation as in progress', () => {
    const release = holdForConsent()

    expect(readIsDisableInProgress()).toBe(true)
    expect(readIsDisableUnsettled()).toBe(true)
    release()
  })
})

describe('following the organization selection of other tabs', () => {
  it('reloads at once when nothing would be lost', () => {
    const reload = follow()

    switchInAnotherTab()

    expect(reload).toHaveBeenCalledOnce()
  })

  it('ignores other keys and unchanged values', () => {
    const reload = follow()

    switchInAnotherTab('a', 'a')
    window.dispatchEvent(
      new StorageEvent('storage', { key: 'theme', newValue: 'b', storageArea: localStorage })
    )

    expect(reload).not.toHaveBeenCalled()
  })

  it('reloads at once for a selection made in this tab, whose callers decide for themselves', () => {
    writeConsentNotice('Read me.')
    const reload = follow()

    window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue: 'b' }))

    expect(reload).toHaveBeenCalledOnce()
  })

  it('waits for a held confirmation to be released, then reloads once', async () => {
    const release = holdForConsent()
    const reload = follow()

    switchInAnotherTab()
    switchInAnotherTab('c', 'b')
    await settle()
    expect(reload).not.toHaveBeenCalled()
    release()
    await settle()

    expect(reload).toHaveBeenCalledOnce()
  })

  it('waits for the account message written as the hold is released', async () => {
    const release = holdForConsent()
    const reload = follow()
    switchInAnotherTab()

    release()
    writeConsentNotice('Read me.')
    await settle()
    expect(reload).not.toHaveBeenCalled()
    writeConsentNotice('')
    await settle()

    expect(reload).toHaveBeenCalledOnce()
  })

  it('drops the waiting reload when the sign-out after the disable completes', async () => {
    const release = holdForConsent()
    const reload = follow()
    switchInAnotherTab()

    release()
    writeSignOutAttempt(PENDING)
    await settle()
    expect(reload).not.toHaveBeenCalled()
    writeSignOutAttempt(DONE)
    await settle()

    // The signed-out tab has nothing to follow, and a reload could cancel a sign-out redirect.
    expect(reload).not.toHaveBeenCalled()
    switchInAnotherTab('c', 'b')
    expect(reload).toHaveBeenCalledOnce()
  })

  it('reloads once a failed sign-out has been dismissed', async () => {
    writeSignOutAttempt(PENDING)
    const reload = follow()
    switchInAnotherTab()

    writeSignOutAttempt(FAILED)
    await settle()
    expect(reload).not.toHaveBeenCalled()
    writeSignOutAttempt({ ...FAILED, hidden: true })
    await settle()

    expect(reload).toHaveBeenCalledOnce()
  })

  it('forgets a waiting reload when it stops following', async () => {
    const release = holdForConsent()
    const reload = follow()
    switchInAnotherTab()

    stop()
    release()
    await settle()

    expect(reload).not.toHaveBeenCalled()
  })
})
