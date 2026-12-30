import { useEffect, useSyncExternalStore } from 'react'
import { clearSelectedOrganization } from '@/lib/organization'
import { writeConsentNotice } from '../consentNotice'
import { assertSameActor, observeSession } from '../sessionRevision'
import { writeSignOutAttempt } from '../signOutAttempt'
import type { AuthProviderImplementation, AuthState, AuthUser } from '../types'

const STORAGE_KEY = 'mock_auth_user'

const DEFAULT_USER: AuthUser = {
  id: '00000000-0000-0000-0000-000000000000',
  email: 'dev@example.com',
  name: 'Dev User',
}

// External store for auth state (allows sharing between hook and login/logout)
let currentUser: AuthUser | null = null
let isLoading = true
const listeners = new Set<() => void>()

function emitChange(): void {
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (listeners.size === 1 && typeof window !== 'undefined') {
    window.addEventListener('storage', handleStorage)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && typeof window !== 'undefined') {
      window.removeEventListener('storage', handleStorage)
    }
  }
}

function getSnapshot(): AuthUser | null {
  return currentUser
}

export function getMockAuthSnapshot(): AuthUser | null {
  return getSnapshot()
}

function readStoredUser(): AuthUser | null {
  const stored = localStorage.getItem(STORAGE_KEY)
  if (!stored) return null
  try {
    const parsed: unknown = JSON.parse(stored)
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'id' in parsed &&
      typeof parsed.id === 'string' &&
      parsed.id.length > 0 &&
      'email' in parsed &&
      typeof parsed.email === 'string' &&
      'name' in parsed &&
      typeof parsed.name === 'string'
    ) {
      return { id: parsed.id, email: parsed.email, name: parsed.name }
    }
  } catch {
    return null
  }
  return null
}

function updateUser(nextUser: AuthUser | null): void {
  observeSession(currentUser?.id, nextUser?.id, true)
  currentUser = nextUser
  isLoading = false
  emitChange()
}

function handleStorage(event: StorageEvent): void {
  if (event.key !== STORAGE_KEY && event.key !== null) return
  try {
    updateUser(readStoredUser())
  } catch {
    updateUser(null)
  }
}

async function readActorId(): Promise<string | null> {
  if (isLoading || !currentUser) return null
  const storedUser = readStoredUser()
  return storedUser?.id === currentUser.id ? currentUser.id : null
}

function getLoadingSnapshot(): boolean {
  return isLoading
}

// Initialize from localStorage
function initializeAuth(): void {
  const previousId = currentUser?.id
  try {
    currentUser = readStoredUser()
  } catch {
    // Ignore parse errors
  }
  observeSession(previousId, currentUser?.id, true)
  isLoading = false
  emitChange()
}

// Initialize once
let initialized = false
function ensureInitialized(): void {
  if (!initialized) {
    initialized = true
    // Use setTimeout to avoid calling during render
    setTimeout(initializeAuth, 0)
  }
}

function login(): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(DEFAULT_USER))
  updateUser(DEFAULT_USER)
}

function logout(expectedActorId?: string): void {
  assertSameActor(expectedActorId, currentUser?.id, readStoredUser()?.id)
  clearSelectedOrganization()
  localStorage.removeItem(STORAGE_KEY)
  updateUser(null)
}

/**
 * Mock auth provider for development and testing.
 * Auto-authenticates with a default dev user.
 * User state is persisted in localStorage.
 */
export function createMockProvider(): AuthProviderImplementation {
  const useAuthState = (): AuthState => {
    const user = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
    const loading = useSyncExternalStore(
      subscribe,
      getLoadingSnapshot,
      () => false // Server snapshot - not loading on server
    )

    useEffect(() => {
      ensureInitialized()
    }, [])

    return {
      user,
      isAuthenticated: user !== null,
      isLoading: loading,
      error: null,
    }
  }

  return {
    useAuthState,
    login,
    logout,
    readActorId,
  }
}

// Reset for testing
export function resetMockAuth(): void {
  writeSignOutAttempt(null)
  writeConsentNotice('')
  const previousId = currentUser?.id
  currentUser = null
  isLoading = false
  localStorage.removeItem(STORAGE_KEY)
  observeSession(previousId, undefined, true)
  initialized = false
  emitChange()
}

// Re-export AuthUser type for use by mock handlers
export type { AuthUser } from '../types'
export { DEFAULT_USER }
