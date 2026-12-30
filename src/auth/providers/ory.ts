import type { FrontendApi, Session } from '@ory/client-fetch'
import { clearSelectedOrganization } from '@/lib/organization'
import { getOryConfig, isLocalOryMode, OryConfigError } from '../oryConfig'
import { createUncachedOryClient } from '../oryUncachedClient'
import type { AuthProviderImplementation, AuthState } from '../types'
import { createExternalAuthStore } from './createExternalStore'

// External store for auth state (using shared utility)
const store = createExternalAuthStore()
let sessionGeneration = 0

async function createOryClient(): Promise<FrontendApi | null> {
  const config = getOryConfig()
  try {
    const { FrontendApi, Configuration } = await import('@ory/client-fetch')
    const oryConfig = new Configuration({
      basePath: config.sdkUrl,
      credentials: 'include',
      headers: { Accept: 'application/json' },
    })
    return new FrontendApi(oryConfig)
  } catch {
    console.error('Ory client initialization failed')
    return null
  }
}

export async function createOryFrontendApi(): Promise<FrontendApi> {
  const client = await createOryClient()
  if (!client) throw new Error('Ory authentication is unavailable.')
  return client
}

function responseStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  if ('status' in error && typeof error.status === 'number') return error.status
  if ('response' in error && typeof error.response === 'object' && error.response !== null) {
    const response = error.response
    if ('status' in response && typeof response.status === 'number') return response.status
  }
  return undefined
}

function sessionError(error: unknown): string {
  if (error instanceof OryConfigError) return error.message
  if (responseStatus(error) === 403) {
    return 'Ory requires another verification step before this session can be used.'
  }
  return 'We could not verify your Ory session. Try again.'
}

function userFromSession(session: Session): AuthState['user'] {
  const identity = session.identity
  // The identity schema decides the traits, so nothing about their shape is assumed.
  const traits = identity?.traits as Record<string, unknown> | undefined
  if (!identity || typeof identity.id !== 'string' || identity.id.length === 0) return null
  // Only the shape: the Kratos identity schema owns the format, and admin@localhost is valid.
  if (!traits || typeof traits.email !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(traits.email)) {
    return null
  }

  const nameTraits = traits.name
  const firstName =
    typeof nameTraits === 'object' && nameTraits !== null && 'first' in nameTraits
      ? String(nameTraits.first ?? '')
      : ''
  const lastName =
    typeof nameTraits === 'object' && nameTraits !== null && 'last' in nameTraits
      ? String(nameTraits.last ?? '')
      : ''
  const name =
    [firstName, lastName].filter(Boolean).join(' ') || traits.email.split('@')[0] || 'User'

  return { id: identity.id, email: traits.email, name }
}

export type OrySessionCheckOutcome =
  | { status: 'authenticated'; user: NonNullable<AuthState['user']> }
  | { status: 'signed-out' }
  | { status: 'failed'; message: string }
  | { status: 'superseded' }

async function checkSession(): Promise<OrySessionCheckOutcome> {
  const generation = ++sessionGeneration
  store.setState({ isLoading: true, error: null })

  let outcome: OrySessionCheckOutcome
  try {
    const client = await createOryClient()
    if (generation !== sessionGeneration) return { status: 'superseded' }
    if (!client) {
      outcome = { status: 'failed', message: 'Ory authentication is unavailable.' }
    } else {
      const session = await client.toSession()
      if (generation !== sessionGeneration) return { status: 'superseded' }
      const user = userFromSession(session)
      outcome = user
        ? { status: 'authenticated', user }
        : { status: 'failed', message: 'Ory returned an incomplete session. Sign in again.' }
    }
  } catch (error) {
    if (generation !== sessionGeneration) return { status: 'superseded' }
    outcome =
      responseStatus(error) === 401
        ? { status: 'signed-out' }
        : { status: 'failed', message: sessionError(error) }
  }

  if (generation !== sessionGeneration) return { status: 'superseded' }
  if (outcome.status === 'authenticated') {
    store.setState({ user: outcome.user, isLoading: false, error: null })
  } else if (outcome.status === 'signed-out') {
    store.setState({ user: null, isLoading: false, error: null })
  } else {
    store.setState({ user: null, isLoading: false, error: outcome.message })
  }
  return outcome
}

async function login(): Promise<void> {
  if (isLocalOryMode()) {
    window.location.href = '/login'
    return
  }

  const config = getOryConfig()
  const returnTo = encodeURIComponent(window.location.href)
  window.location.href = `${config.sdkUrl}/self-service/login/browser?return_to=${returnTo}`
}

async function logout(expectedActorId?: string): Promise<void> {
  const actorBeforeLogout = store.getSnapshot().user?.id
  if (expectedActorId && actorBeforeLogout && actorBeforeLogout !== expectedActorId) return
  const generation = ++sessionGeneration
  store.setState({ isLoading: true, error: null })
  clearSelectedOrganization()

  try {
    const client = await createOryClient()
    if (generation !== sessionGeneration) return
    if (!client) {
      store.setState({
        user: actorBeforeLogout ? store.getSnapshot().user : null,
        isLoading: false,
        error: 'Sign out could not be completed.',
      })
      return
    }
    if (expectedActorId) {
      const session = userFromSession(await client.toSession())
      if (generation !== sessionGeneration || session?.id !== expectedActorId) {
        store.setState({ isLoading: false })
        return
      }
    }

    const { logout_url } = await client.createBrowserLogoutFlow()
    if (generation !== sessionGeneration) return
    store.setState({ user: null, isLoading: false, error: null })
    window.location.href = logout_url
  } catch {
    if (generation !== sessionGeneration) return
    console.error('Ory logout failed')
    store.setState({
      ...(expectedActorId ? {} : { user: null }),
      isLoading: false,
      error: 'Sign out could not be completed.',
    })
    if (expectedActorId) throw new Error('Sign out could not be completed.')
  }
}

// Initialize on first use
let initialized = false
function ensureInitialized(): void {
  if (!initialized) {
    initialized = true
    void checkSession()
  }
}

/**
 * Ory authentication provider.
 * Uses @ory/client-fetch for session management.
 * Redirects to Ory hosted UI for login/logout.
 */
export function createOryProvider(): AuthProviderImplementation {
  ensureInitialized()

  const useAuthState = (): AuthState => {
    const state = store.useStore()
    return {
      user: state.user,
      isAuthenticated: state.user !== null,
      isLoading: state.isLoading,
      error: state.error,
    }
  }

  const readActorId = async (): Promise<string | null> => {
    const before = store.getSnapshot()
    if (before.isLoading || !before.user) return null

    const session = await (await createUncachedOryClient()).toSession()
    const verifiedUser = userFromSession(session)
    const after = store.getSnapshot()
    return verifiedUser?.id === before.user.id &&
      !after.isLoading &&
      after.user?.id === before.user.id
      ? before.user.id
      : null
  }

  return {
    useAuthState,
    login,
    logout,
    readActorId,
  }
}

export function recheckOrySession(): Promise<OrySessionCheckOutcome> {
  return checkSession()
}

// Reset for testing
export function resetOryAuth(): void {
  sessionGeneration += 1
  store.reset()
  initialized = false
}
