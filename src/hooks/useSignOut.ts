import { useRef, useSyncExternalStore } from 'react'
import { useAuth } from '@/auth'
import { SessionActorChangedError } from '@/auth/sessionRevision'
import {
  readSignOutAttempt,
  subscribeSignOutAttempt,
  writeSignOutAttempt,
} from '@/auth/signOutAttempt'
import { REPLACED_ACCOUNT } from './useAccountDisableConsent'

const FAILED = 'Sign out could not be completed.'

export function useSignOut() {
  const auth = useAuth()
  const authRef = useRef(auth)
  authRef.current = auth
  const attempt = useSyncExternalStore(
    subscribeSignOutAttempt,
    readSignOutAttempt,
    readSignOutAttempt
  )
  // Some providers report a failed sign-out in their state instead of rejecting.
  const providerError = auth.error?.toLowerCase().includes('sign out') ? auth.error : null

  // A retry guarded on the old actor can only be refused once another account is signed in.
  const superseded =
    attempt?.error != null &&
    attempt.actorId !== null &&
    auth.user != null &&
    auth.user.id !== attempt.actorId

  /** Pass an actor only for the sign-out after self-disable, which must not hit anyone else. */
  async function signOut(actorId: string | null = null, accountDisabled = false): Promise<void> {
    const base = { actorId, accountDisabled, replaced: false, error: null, isPending: false }
    writeSignOutAttempt({ ...base, isPending: true })
    try {
      await authRef.current.logout(actorId ?? undefined)
      writeSignOutAttempt(base)
    } catch (error) {
      if (error instanceof SessionActorChangedError) {
        writeSignOutAttempt({ ...base, replaced: true, error: REPLACED_ACCOUNT })
      } else {
        const message = error instanceof Error ? error.message : FAILED
        writeSignOutAttempt({ ...base, error: message })
      }
    }
  }

  return {
    attempt,
    replaced: superseded || attempt?.replaced === true,
    error: superseded ? REPLACED_ACCOUNT : (attempt?.error ?? providerError),
    signOut,
    retry: () => signOut(attempt?.actorId ?? null, attempt?.accountDisabled ?? false),
    dismiss: () => writeSignOutAttempt(null),
  }
}
