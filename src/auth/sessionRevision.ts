const STORAGE_KEY = 'auth_session_revision'
/** A guarded sign-out found another account signed in, so it signed nobody out. */
export class SessionActorChangedError extends Error {
  constructor() {
    super('A different account is signed in.')
    this.name = 'SessionActorChangedError'
  }
}

/** Refuse only when a different actor is positively observed: no session is not a different actor. */
export function assertSameActor(expectedActorId: string | undefined, ...observed: unknown[]): void {
  if (!expectedActorId) return
  for (const actorId of observed) {
    if (typeof actorId === 'string' && actorId !== expectedActorId) {
      throw new SessionActorChangedError()
    }
  }
}

const listeners = new Set<() => void>()
let storageListenerAttached = false

function emitChange(): void {
  for (const listener of listeners) listener()
}

function handleStorage(event: StorageEvent): void {
  if (event.key === STORAGE_KEY || event.key === null) emitChange()
}

export function readSessionRevision(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

/** The revision is opaque apart from whether the app last saw a signed-in session. */
const SIGNED_IN_PREFIX = 'in:'

export function hasSignedInSession(): boolean {
  return readSessionRevision()?.startsWith(SIGNED_IN_PREFIX) === true
}

function advanceSessionRevision(signedIn: boolean): void {
  const random =
    typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

  try {
    window.localStorage.setItem(STORAGE_KEY, `${signedIn ? SIGNED_IN_PREFIX : 'out:'}${random}`)
  } catch {
    // An unreadable revision already invalidates consent.
  }
  emitChange()
}

/**
 * Called by a provider on every auth state update. Advances the revision on sign-in, sign-out
 * and actor changes, and not when a page load restores the session already recorded.
 * No identity is stored.
 */
export function observeSession(
  previousActorId: string | undefined,
  actorId: string | undefined,
  settled: boolean
): void {
  const recordedSignedIn = hasSignedInSession()
  const changed = previousActorId !== actorId
  const restored = previousActorId === undefined && recordedSignedIn
  const endedUnobserved = settled && actorId === undefined && recordedSignedIn
  if ((changed && !restored) || endedUnobserved) advanceSessionRevision(actorId !== undefined)
}

export function subscribeSessionRevision(listener: () => void): () => void {
  listeners.add(listener)
  if (!storageListenerAttached && typeof window !== 'undefined') {
    window.addEventListener('storage', handleStorage)
    storageListenerAttached = true
  }

  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && storageListenerAttached && typeof window !== 'undefined') {
      window.removeEventListener('storage', handleStorage)
      storageListenerAttached = false
    }
  }
}
