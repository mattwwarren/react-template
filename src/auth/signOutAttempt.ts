import { createValueStore } from '@/lib/valueStore'

/** What a provider puts in its state when a sign-out fails without rejecting. */
export const SIGN_OUT_FAILED = 'Sign out could not be completed.'

/**
 * The last sign-out asked for from the account menu. It lives outside React because a provider
 * that loads while signing out unmounts the menu, and its retry must keep the actor guard.
 */
export interface SignOutAttempt {
  /** Set only for the sign-out that follows self-disable. */
  actorId: string | null
  accountDisabled: boolean
  /** Another account was signed in, so nobody was signed out. */
  replaced: boolean
  error: string | null
  isPending: boolean
  /** The message was dismissed. The attempt stays, so a retry keeps its actor guard. */
  hidden: boolean
  /** This attempt is a retry, so its control keeps focus if the menu is remounted. */
  retried: boolean
}

const store = createValueStore<SignOutAttempt | null>(null)

export const readSignOutAttempt = store.read
export const writeSignOutAttempt = store.write
export const subscribeSignOutAttempt = store.subscribe
