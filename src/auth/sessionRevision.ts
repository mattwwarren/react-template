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

export function advanceSessionRevision(): string | null {
  const revision =
    typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

  try {
    window.localStorage.setItem(STORAGE_KEY, revision)
  } catch {
    emitChange()
    return null
  }
  emitChange()
  return revision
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
