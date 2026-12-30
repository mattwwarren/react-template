import { useRef, useSyncExternalStore } from 'react'
import { useAuth } from '@/auth'
import { SessionActorChangedError } from '@/auth/sessionRevision'
import {
  readSignOutAttempt,
  type SignOutAttempt,
  subscribeSignOutAttempt,
  writeSignOutAttempt,
} from '@/auth/signOutAttempt'
import { REPLACED_ACCOUNT } from './useAccountDisableConsent'

const FAILED = 'Sign out could not be completed.'

/** Records a dismissal when the failure came from the provider's state, not from an attempt. */
const NO_ATTEMPT: SignOutAttempt = {
  actorId: null,
  accountDisabled: false,
  replaced: false,
  error: null,
  isPending: false,
  hidden: false,
  retried: false,
}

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

  const error = superseded ? REPLACED_ACCOUNT : (attempt?.error ?? providerError)

  /** `previousError` marks a retry: it stays on record so the retry control stays mounted. */
  async function run(
    actorId: string | null,
    accountDisabled: boolean,
    previousError: string | null
  ): Promise<void> {
    const base: SignOutAttempt = {
      actorId,
      accountDisabled,
      replaced: false,
      error: null,
      isPending: false,
      hidden: false,
      retried: previousError !== null,
    }
    writeSignOutAttempt({ ...base, error: previousError, isPending: true })
    try {
      await authRef.current.logout(actorId ?? undefined)
      writeSignOutAttempt(base)
    } catch (failure) {
      if (failure instanceof SessionActorChangedError) {
        writeSignOutAttempt({ ...base, replaced: true, error: REPLACED_ACCOUNT })
      } else {
        const message = failure instanceof Error ? failure.message : FAILED
        writeSignOutAttempt({ ...base, error: message })
      }
    }
  }

  return {
    attempt,
    replaced: superseded || attempt?.replaced === true,
    error,
    /** Pass an actor only for the sign-out after self-disable, which must not hit anyone else. */
    signOut: (actorId: string | null = null, accountDisabled = false) =>
      run(actorId, accountDisabled, null),
    retry: async (): Promise<void> => {
      if (readSignOutAttempt()?.isPending) return
      await run(attempt?.actorId ?? null, attempt?.accountDisabled ?? false, error)
    },
    /** Dismiss the message of a failure that can still be retried. */
    hide: () => writeSignOutAttempt({ ...(attempt ?? NO_ATTEMPT), hidden: true }),
    clear: () => writeSignOutAttempt(null),
  }
}
