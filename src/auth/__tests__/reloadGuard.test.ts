import { afterEach, describe, expect, it } from 'vitest'
import { holdForConsent } from '@/auth/consentHold'
import { writeConsentNotice } from '@/auth/consentNotice'
import { readIsDisableInProgress, readIsDisableUnsettled } from '@/auth/reloadGuard'
import { type SignOutAttempt, writeSignOutAttempt } from '@/auth/signOutAttempt'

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

afterEach(() => {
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
