/**
 * Self-disable state lives in memory, so a document reload destroys it. Everything that would
 * reload, by selecting an organization or by following another tab's selection, asks here first.
 */

import { useSyncExternalStore } from 'react'
import { readIsConsentHeld, subscribeConsentHold } from './consentHold'
import { readConsentNotice, subscribeConsentNotice } from './consentNotice'
import { readSignOutAttempt, subscribeSignOutAttempt } from './signOutAttempt'

/** A reload now would cut off a confirmation, its request or the sign-out that follows. */
export function readIsDisableInProgress(): boolean {
  const attempt = readSignOutAttempt()
  return readIsConsentHeld() || (attempt?.accountDisabled === true && attempt.isPending)
}

/** A reload now would do that, or lose an outcome nobody has read yet. */
export function readIsDisableUnsettled(): boolean {
  const attempt = readSignOutAttempt()
  const hasUnreadFailure =
    attempt?.accountDisabled === true && attempt.error !== null && !attempt.hidden
  return readIsDisableInProgress() || readConsentNotice() !== '' || hasUnreadFailure
}

function subscribe(listener: () => void): () => void {
  const unsubscribes = [
    subscribeConsentHold(listener),
    subscribeConsentNotice(listener),
    subscribeSignOutAttempt(listener),
  ]
  return () => {
    for (const unsubscribe of unsubscribes) unsubscribe()
  }
}

/** For a reload the person asks for: they have the message in front of them. */
export function useIsDisableInProgress(): boolean {
  return useSyncExternalStore(subscribe, readIsDisableInProgress, readIsDisableInProgress)
}

/** For a reload nobody asked for. */
export function useIsDisableUnsettled(): boolean {
  return useSyncExternalStore(subscribe, readIsDisableUnsettled, readIsDisableUnsettled)
}
