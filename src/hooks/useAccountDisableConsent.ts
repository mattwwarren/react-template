import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useAuth } from '@/auth'
import { holdForConsent } from '@/auth/consentHold'
import { readConsentNotice, subscribeConsentNotice, writeConsentNotice } from '@/auth/consentNotice'
import { readSessionRevision, subscribeSessionRevision } from '@/auth/sessionRevision'
import {
  type DisableAccountConsent,
  InvalidatedAccountConsentError,
  useDisableMyAccount,
} from './useUsers'

export const INVALIDATED_CONSENT = new InvalidatedAccountConsentError().message
export const REPLACED_ACCOUNT =
  'The confirmed account was disabled. A different account is signed in now, so it was not signed out.'

interface Binding extends DisableAccountConsent {
  revision: string
  /** Set once confirm starts, so a second confirm cannot reset the first. */
  submitting: boolean
  /** Set once the POST is on the wire. It can no longer be cancelled or invalidated. */
  dispatched: boolean
  /** The server's explanation while the dialog shows it, cleared when confirm starts again. */
  refusal: string
  /** Lets the page reload again: nothing is left that it would lose. */
  release: () => void
}

/**
 * Consent for disabling the signed-in account. Before the request is sent, a cancel, an
 * unmount or any session change discards it. After that only the outcome counts.
 */
export function useAccountDisableConsent({
  onDisabled,
}: {
  onDisabled: (actorId: string) => void
}) {
  const auth = useAuth()
  const authRef = useRef(auth)
  authRef.current = auth
  const mutation = useDisableMyAccount()
  const bindingRef = useRef<Binding | null>(null)
  const isMountedRef = useRef(false)
  const [binding, setBinding] = useState<Binding | null>(null)
  const [isDispatched, setDispatched] = useState(false)
  const notice = useSyncExternalStore(subscribeConsentNotice, readConsentNotice, readConsentNotice)

  const end = useCallback((): void => {
    bindingRef.current?.release()
    bindingRef.current = null
    setBinding(null)
    setDispatched(false)
  }, [])

  const discard = useCallback(
    (message = '', expected?: Binding): void => {
      const active = bindingRef.current
      if (!active || active.dispatched || (expected && active !== expected)) return
      end()
      if (message) writeConsentNotice(message)
    },
    [end]
  )

  function open(): void {
    const actorId = auth.user?.id
    const reader = auth.readActorId
    const revision = readSessionRevision()
    if (!actorId || !auth.isAuthenticated || auth.isLoading || !revision) {
      writeConsentNotice(INVALIDATED_CONSENT)
      return
    }

    mutation.reset()
    writeConsentNotice('')
    const next: Binding = {
      actorId,
      revision,
      submitting: false,
      dispatched: false,
      refusal: '',
      release: holdForConsent(),
      readActorId: reader,
      isCurrent: () => {
        const latest = authRef.current
        return (
          bindingRef.current === next &&
          latest.isAuthenticated &&
          !latest.isLoading &&
          latest.user?.id === actorId &&
          latest.readActorId === reader &&
          readSessionRevision() === revision
        )
      },
      isActorReplaced: () => {
        const latest = authRef.current.user?.id
        return latest !== undefined && latest !== actorId
      },
      onDispatch: () => {
        next.dispatched = true
        setDispatched(true)
      },
    }
    bindingRef.current = next
    setBinding(next)
  }

  async function confirm(): Promise<void> {
    const active = bindingRef.current
    if (active?.submitting) return
    if (!active?.isCurrent()) {
      discard(INVALIDATED_CONSENT)
      return
    }

    active.submitting = true
    active.refusal = ''
    try {
      const result = await mutation.mutateAsync(active)
      end()
      if (result.actorChanged) writeConsentNotice(REPLACED_ACCOUNT)
      else onDisabled(active.actorId)
    } catch (error) {
      active.submitting = false
      active.dispatched = false
      // Cancelled, and perhaps replaced by a later confirmation: its state is not this one's.
      if (bindingRef.current !== active) return
      setDispatched(false)
      if (error instanceof InvalidatedAccountConsentError) {
        discard(INVALIDATED_CONSENT, active)
      } else if (!active.isCurrent()) {
        const reason = error instanceof Error ? `${error.message} ` : ''
        discard(`${reason}${INVALIDATED_CONSENT}`, active)
      } else if (error instanceof Error) {
        // The dialog stays open and shows the server's explanation.
        active.refusal = error.message
        // The menu was remounted while the request was out: its dialog is gone, the notice is not.
        if (!isMountedRef.current) {
          writeConsentNotice(error.message)
          end()
        }
      }
    }
  }

  // Unmounting withdraws consent that has not been sent yet, and tells whatever signed-in UI
  // replaces this menu why: the server's refusal if the dialog showed one, else invalidation.
  // A sign-out clears the message after this cleanup has run.
  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      discard(bindingRef.current?.refusal || INVALIDATED_CONSENT)
    }
  }, [discard])

  useEffect(() => {
    const active = bindingRef.current
    if (!active) return
    const signedOut = !auth.isAuthenticated || auth.isLoading || auth.user?.id !== active.actorId
    if (signedOut || !active.isCurrent()) discard(INVALIDATED_CONSENT, active)
  }, [auth, discard])

  useEffect(() => {
    if (!binding) return
    const invalidate = () => discard(INVALIDATED_CONSENT, binding)
    const checkProvider = async () => {
      try {
        const actorId = await binding.readActorId()
        if (actorId !== binding.actorId || !binding.isCurrent()) invalidate()
      } catch {
        invalidate()
      }
    }
    const checkRevision = () => {
      if (readSessionRevision() !== binding.revision) invalidate()
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void checkProvider()
    }

    const unsubscribe = subscribeSessionRevision(checkRevision)
    window.addEventListener('focus', checkProvider)
    window.addEventListener('pageshow', checkProvider)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      unsubscribe()
      window.removeEventListener('focus', checkProvider)
      window.removeEventListener('pageshow', checkProvider)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [binding, discard])

  return {
    isOpen: binding !== null,
    open,
    cancel: () => discard(),
    confirm,
    isPending: mutation.isPending,
    isDispatched,
    error: mutation.error?.message ?? null,
    notice,
    setNotice: writeConsentNotice,
  }
}
