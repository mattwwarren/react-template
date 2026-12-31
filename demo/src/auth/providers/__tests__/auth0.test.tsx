import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AuthState } from '../../types'

interface Auth0Snapshot {
  isAuthenticated: boolean
  isLoading: boolean
  user?: {
    sub: string
    email?: string
    name?: string
    nickname?: string
  }
  error?: Error
  loginWithRedirect: () => Promise<void>
  logout: (options?: { logoutParams?: { returnTo?: string } }) => void
}

interface ProviderProps {
  domain: string
  clientId: string
  authorizationParams?: { redirect_uri?: string; audience?: string }
  children: ReactNode
}

const sdk = vi.hoisted(() => ({
  snapshot: { current: null as Auth0Snapshot | null },
  login: vi.fn<() => Promise<void>>(),
  logout: vi.fn<(options?: { logoutParams?: { returnTo?: string } }) => void>(),
  providerProps: [] as Array<Omit<ProviderProps, 'children'>>,
  unavailable: false,
}))

let restoreLocation: (() => void) | null = null

function stubLocation(href: string) {
  const original = window.location
  const location = { href, origin: new URL(href).origin }
  Object.defineProperty(window, 'location', { configurable: true, value: location })
  restoreLocation = () => {
    Object.defineProperty(window, 'location', { configurable: true, value: original })
    restoreLocation = null
  }
  return location
}

function expectSnapshot(
  state: AuthState,
  user: AuthState['user'],
  isLoading: boolean,
  error: string | null
): void {
  expect(state).toEqual({ user, isAuthenticated: user !== null, isLoading, error })
}

function snapshot(
  values: Pick<Auth0Snapshot, 'isAuthenticated' | 'isLoading' | 'user' | 'error'>
): Auth0Snapshot {
  return { ...values, loginWithRedirect: sdk.login, logout: sdk.logout }
}

// Vitest keeps an evaluated mock across resetModules, so a later throwing factory never runs.
// The exports throw on access instead, inside the provider's SDK-loading try block.
function registerSdkMock(): void {
  const assertAvailable = (): void => {
    if (sdk.unavailable) throw new Error("Cannot find module '@auth0/auth0-react'")
  }
  const Auth0Provider = ({ children, domain, clientId, authorizationParams }: ProviderProps) => {
    sdk.providerProps.push({ domain, clientId, authorizationParams })
    return children
  }
  const useAuth0 = () => {
    if (!sdk.snapshot.current) throw new Error('Auth0 test snapshot was not initialized')
    return sdk.snapshot.current
  }

  vi.doMock('@auth0/auth0-react', () => ({
    get Auth0Provider() {
      assertAvailable()
      return Auth0Provider
    },
    get useAuth0() {
      assertAvailable()
      return useAuth0
    },
  }))
}

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  sdk.snapshot.current = snapshot({ isAuthenticated: false, isLoading: true })
  sdk.providerProps.length = 0
  sdk.unavailable = false
  sdk.login.mockResolvedValue()
  vi.stubEnv('VITE_AUTH0_DOMAIN', 'tenant.example.test')
  vi.stubEnv('VITE_AUTH0_CLIENT_ID', 'react-client')
  vi.stubEnv('VITE_AUTH0_AUDIENCE', 'https://api.example.test')
})

afterEach(() => {
  restoreLocation?.()
  vi.doUnmock('@auth0/auth0-react')
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('Auth0 provider', () => {
  it('bridges loading, authenticated and signed-out SDK snapshots through the public hook', async () => {
    registerSdkMock()
    const providerModule = await import('../auth0')
    const provider = providerModule.createAuth0Provider()
    const { result, rerender, unmount } = renderHook(provider.useAuthState, {
      wrapper: provider.wrapper,
    })

    expectSnapshot(result.current, null, true, null)
    await waitFor(() => expect(sdk.providerProps.length).toBeGreaterThan(0))
    expect(sdk.providerProps.at(-1)).toEqual({
      domain: 'tenant.example.test',
      clientId: 'react-client',
      authorizationParams: {
        redirect_uri: `${window.location.origin}/auth/callback`,
        audience: 'https://api.example.test',
      },
    })

    sdk.snapshot.current = snapshot({
      isAuthenticated: true,
      isLoading: false,
      user: { sub: 'auth0-user', email: 'person@example.test' },
    })
    rerender()
    await waitFor(() =>
      expectSnapshot(
        result.current,
        { id: 'auth0-user', email: 'person@example.test', name: 'person' },
        false,
        null
      )
    )

    await act(async () => provider.login())
    expect(sdk.login).toHaveBeenCalledOnce()
    await act(async () => provider.logout())
    expect(sdk.logout).toHaveBeenCalledWith({
      logoutParams: { returnTo: window.location.origin },
    })

    sdk.snapshot.current = snapshot({ isAuthenticated: false, isLoading: false })
    rerender()
    await waitFor(() => expectSnapshot(result.current, null, false, null))
    unmount()
    providerModule.resetAuth0()
  })

  it('surfaces an SDK Error message and clears it when the SDK recovers', async () => {
    registerSdkMock()
    sdk.snapshot.current = snapshot({ isAuthenticated: false, isLoading: true })
    vi.stubEnv('VITE_AUTH0_AUDIENCE', '')
    const providerModule = await import('../auth0')
    const provider = providerModule.createAuth0Provider()
    const { result, rerender, unmount } = renderHook(provider.useAuthState, {
      wrapper: provider.wrapper,
    })

    await waitFor(() => expect(sdk.providerProps.length).toBeGreaterThan(0))
    expect(sdk.providerProps.at(-1)?.authorizationParams).toEqual({
      redirect_uri: `${window.location.origin}/auth/callback`,
    })

    sdk.snapshot.current = snapshot({
      isAuthenticated: false,
      isLoading: false,
      error: new Error('Auth0 token exchange failed'),
    })
    rerender()
    await waitFor(() => expectSnapshot(result.current, null, false, 'Auth0 token exchange failed'))

    sdk.snapshot.current = snapshot({ isAuthenticated: false, isLoading: false })
    rerender()
    await waitFor(() => expectSnapshot(result.current, null, false, null))
    unmount()
    providerModule.resetAuth0()
  })

  it('reports the SDK as unavailable and falls back to hosted URLs when the import fails', async () => {
    registerSdkMock()
    sdk.unavailable = true
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    const providerModule = await import('../auth0')
    const provider = providerModule.createAuth0Provider()
    const { result, unmount } = renderHook(provider.useAuthState, {
      wrapper: provider.wrapper,
    })

    await waitFor(() => expectSnapshot(result.current, null, false, 'Auth0 SDK not available'))
    expect(consoleError).toHaveBeenCalledWith(
      'Auth0 SDK (@auth0/auth0-react) not installed. Please run: npm install @auth0/auth0-react'
    )

    const currentLocation = stubLocation('https://app.example.test/dashboard')
    await act(async () => provider.login())
    expect(currentLocation.href).toBe(
      `https://tenant.example.test/authorize?client_id=react-client&redirect_uri=${encodeURIComponent(`${window.location.origin}/auth/callback`)}&response_type=code&scope=openid%20profile%20email`
    )
    provider.logout()
    expect(currentLocation.href).toBe(
      `https://tenant.example.test/v2/logout?client_id=react-client&returnTo=${encodeURIComponent(window.location.origin)}`
    )

    expect(sdk.providerProps).toEqual([])
    unmount()
    providerModule.resetAuth0()
  })

  it('reads the settled SDK subject and refuses to sign out a replacement actor', async () => {
    registerSdkMock()
    sdk.snapshot.current = snapshot({
      isAuthenticated: true,
      isLoading: false,
      user: { sub: 'auth0-user' },
    })
    const providerModule = await import('../auth0')
    const provider = providerModule.createAuth0Provider()
    await expect(provider.readActorId()).resolves.toBeNull()
    const { result, rerender, unmount } = renderHook(provider.useAuthState, {
      wrapper: provider.wrapper,
    })
    await waitFor(() => expect(result.current.user?.id).toBe('auth0-user'))
    await expect(provider.readActorId()).resolves.toBe('auth0-user')

    await expect(provider.logout('replacement-user')).rejects.toMatchObject({
      name: 'SessionActorChangedError',
    })
    expect(sdk.logout).not.toHaveBeenCalled()

    sdk.snapshot.current = snapshot({
      isAuthenticated: true,
      isLoading: false,
      user: { sub: 'replacement-user' },
    })
    rerender()
    await waitFor(() => expect(result.current.user?.id).toBe('replacement-user'))
    await expect(provider.readActorId()).resolves.toBe('replacement-user')
    await act(async () => provider.logout('replacement-user'))
    expect(sdk.logout).toHaveBeenCalledOnce()
    sdk.logout.mockRejectedValueOnce(new Error('redirect blocked'))
    await expect(provider.logout()).rejects.toThrow('redirect blocked')

    sdk.snapshot.current = snapshot({ isAuthenticated: false, isLoading: false })
    rerender()
    await waitFor(() => expect(result.current.user).toBeNull())
    await expect(provider.readActorId()).resolves.toBeNull()

    // No current session is not a different actor: the sign-out goes ahead.
    sdk.logout.mockClear()
    await act(async () => provider.logout('replacement-user'))
    expect(sdk.logout).toHaveBeenCalledOnce()

    unmount()
    providerModule.resetAuth0()
  })
})
