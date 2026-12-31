/**
 * Self-disable state lives in memory, so a document reload destroys it. Everything that would
 * reload, by selecting an organization or by following another tab's selection, asks here first.
 */

import { useSyncExternalStore } from 'react'
import { SELECTED_ORGANIZATION_KEY } from '@/lib/organization'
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

/**
 * Reload when another tab changes the organization selection, as soon as nothing would be lost.
 * Returns the function that stops following.
 */
export function followSelectionAcrossTabs(reload: () => void): () => void {
  let stopWaiting: (() => void) | null = null

  function waitToReload(): void {
    const earlier = readSignOutAttempt()
    const look = () => {
      if (stopWaiting !== stop) return
      const attempt = readSignOutAttempt()
      // The sign-out after the disable went through while waiting: the selection left with the
      // session, and a reload could cancel the provider's sign-out redirect.
      const isSignedOut =
        attempt !== earlier &&
        attempt?.accountDisabled === true &&
        !attempt.isPending &&
        attempt.error === null
      if (!isSignedOut && readIsDisableUnsettled()) return
      stop()
      if (!isSignedOut) reload()
    }
    // Looked at after the current task: an outcome is recorded just after its hold is released.
    const unsubscribe = subscribe(() => queueMicrotask(look))
    const stop = () => {
      unsubscribe()
      stopWaiting = null
    }
    stopWaiting = stop
  }

  function handleStorage(event: StorageEvent): void {
    if (event.key !== SELECTED_ORGANIZATION_KEY || event.newValue === event.oldValue) return
    // This tab's own selection names no storage area, and its caller has already asked.
    if (!event.storageArea || !readIsDisableUnsettled()) reload()
    else if (!stopWaiting) waitToReload()
  }

  window.addEventListener('storage', handleStorage)
  return () => {
    window.removeEventListener('storage', handleStorage)
    stopWaiting?.()
  }
}
