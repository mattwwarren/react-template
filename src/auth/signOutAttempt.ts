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

let attempt: SignOutAttempt | null = null
const listeners = new Set<() => void>()

export function readSignOutAttempt(): SignOutAttempt | null {
  return attempt
}

export function writeSignOutAttempt(next: SignOutAttempt | null): void {
  attempt = next
  for (const listener of listeners) listener()
}

export function subscribeSignOutAttempt(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
