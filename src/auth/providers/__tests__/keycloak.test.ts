import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AuthState } from '../../types'

interface KeycloakOptions {
  url: string
  realm: string
  clientId: string
}

interface InitOptions {
  onLoad: string
  checkLoginIframe: boolean
}

interface KeycloakToken {
  sub: string
  email?: string
  name?: string
  preferred_username?: string
}

const sdk = vi.hoisted(() => ({
  init: vi.fn<(options: InitOptions) => Promise<boolean>>(),
  login: vi.fn<() => Promise<void>>(),
  logout: vi.fn<(options?: { redirectUri?: string }) => Promise<void>>(),
  updateToken: vi.fn<(minValidity: number) => Promise<boolean>>(),
  authenticated: false as boolean,
  tokenParsed: null as KeycloakToken | null,
  configurations: [] as KeycloakOptions[],
  initOptions: [] as InitOptions[],
}))

function expectSnapshot(
  state: AuthState,
  user: AuthState['user'],
  isLoading: boolean,
  error: string | null
): void {
  expect(state).toEqual({ user, isAuthenticated: user !== null, isLoading, error })
}

function registerSdkMock(): void {
  vi.doMock('keycloak-js', () => ({
    default: class {
      authenticated: boolean
      tokenParsed: KeycloakToken | undefined

      constructor(options: KeycloakOptions) {
        sdk.configurations.push(options)
        this.authenticated = sdk.authenticated
        this.tokenParsed = sdk.tokenParsed ?? undefined
      }

      init(options: InitOptions): Promise<boolean> {
        sdk.initOptions.push(options)
        return sdk.init(options)
      }

      login(): Promise<void> {
        return sdk.login()
      }

      logout(options?: { redirectUri?: string }): Promise<void> {
        return sdk.logout(options)
      }

      updateToken(minValidity: number): Promise<boolean> {
        return sdk.updateToken(minValidity)
      }
    },
  }))
}

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  sdk.authenticated = false
  sdk.tokenParsed = null
  sdk.configurations.length = 0
  sdk.initOptions.length = 0
  sdk.init.mockResolvedValue(false)
  sdk.login.mockResolvedValue()
  sdk.logout.mockResolvedValue()
  sdk.updateToken.mockResolvedValue(true)
  vi.stubEnv('VITE_KEYCLOAK_URL', 'https://keycloak.example.test')
  vi.stubEnv('VITE_KEYCLOAK_REALM', 'template')
  vi.stubEnv('VITE_KEYCLOAK_CLIENT_ID', 'react-client')
  registerSdkMock()
})

afterEach(() => {
  vi.useRealTimers()
  vi.doUnmock('keycloak-js')
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('Keycloak provider', () => {
  it('starts loading, uses check-sso, and remains signed out when initialization returns false', async () => {
    let releaseInit: ((authenticated: boolean) => void) | undefined
    sdk.init.mockReturnValueOnce(
      new Promise((resolve) => {
        releaseInit = resolve
      })
    )

    const providerModule = await import('../keycloak')
    const provider = providerModule.createKeycloakProvider()
    const { result, unmount } = renderHook(provider.useAuthState)

    expectSnapshot(result.current, null, true, null)
    await waitFor(() => expect(sdk.init).toHaveBeenCalledOnce())
    expect(sdk.configurations).toEqual([
      { url: 'https://keycloak.example.test', realm: 'template', clientId: 'react-client' },
    ])
    expect(sdk.initOptions).toEqual([{ onLoad: 'check-sso', checkLoginIframe: false }])

    await act(async () => releaseInit?.(false))
    await waitFor(() => expectSnapshot(result.current, null, false, null))

    unmount()
    vi.useFakeTimers()
    const signedOutMount = renderHook(provider.useAuthState)
    await act(async () => vi.advanceTimersByTimeAsync(60000))
    expect(sdk.updateToken).not.toHaveBeenCalled()
    signedOutMount.unmount()
    providerModule.resetKeycloakAuth()
  })

  it('surfaces initialization errors and recovers on a later authenticated initialization', async () => {
    sdk.init.mockRejectedValueOnce(new Error('Keycloak unavailable')).mockResolvedValueOnce(true)
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const providerModule = await import('../keycloak')
    const provider = providerModule.createKeycloakProvider()
    const first = renderHook(provider.useAuthState)
    await waitFor(() => expectSnapshot(first.result.current, null, false, 'Keycloak unavailable'))
    expect(consoleError).toHaveBeenCalledWith('Keycloak initialization error:', expect.any(Error))
    first.unmount()

    providerModule.resetKeycloakAuth()
    sdk.authenticated = true
    sdk.tokenParsed = {
      sub: 'keycloak-user',
      email: 'person@example.test',
      name: 'Kai User',
    }
    const recoveredProvider = providerModule.createKeycloakProvider()
    const recovered = renderHook(recoveredProvider.useAuthState)
    await waitFor(() =>
      expectSnapshot(
        recovered.result.current,
        { id: 'keycloak-user', email: 'person@example.test', name: 'Kai User' },
        false,
        null
      )
    )

    await act(async () => recoveredProvider.login())
    expect(sdk.login).toHaveBeenCalledOnce()
    await act(async () => recoveredProvider.logout())
    expect(sdk.logout).toHaveBeenCalledWith({ redirectUri: window.location.origin })
    expectSnapshot(recovered.result.current, null, false, null)

    recovered.unmount()
    providerModule.resetKeycloakAuth()
  })

  it('refreshes authenticated sessions, clears user on rejection, and stops after unmount', async () => {
    sdk.authenticated = true
    sdk.tokenParsed = { sub: 'keycloak-user', preferred_username: 'pat' }
    sdk.init.mockResolvedValueOnce(true)

    const providerModule = await import('../keycloak')
    const provider = providerModule.createKeycloakProvider()
    const initial = renderHook(provider.useAuthState)
    await waitFor(() =>
      expectSnapshot(
        initial.result.current,
        { id: 'keycloak-user', email: '', name: 'pat' },
        false,
        null
      )
    )
    initial.unmount()

    vi.useFakeTimers()
    const mounted = renderHook(provider.useAuthState)
    sdk.updateToken.mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('refresh failed'))

    await act(async () => vi.advanceTimersByTimeAsync(60000))
    expect(sdk.updateToken).toHaveBeenNthCalledWith(1, 60)
    expectSnapshot(
      mounted.result.current,
      { id: 'keycloak-user', email: '', name: 'pat' },
      false,
      null
    )

    await act(async () => vi.advanceTimersByTimeAsync(60000))
    expectSnapshot(mounted.result.current, null, false, null)
    expect(sdk.updateToken).toHaveBeenNthCalledWith(2, 60)

    mounted.unmount()
    await act(async () => vi.advanceTimersByTimeAsync(60000))
    expect(sdk.updateToken).toHaveBeenCalledTimes(2)
    providerModule.resetKeycloakAuth()
  })

  it('reports a missing-module-shaped initialization error through the public error field', async () => {
    sdk.init.mockRejectedValueOnce(new Error("Cannot find module 'keycloak-js'"))
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    const providerModule = await import('../keycloak')
    const provider = providerModule.createKeycloakProvider()
    const { result, unmount } = renderHook(provider.useAuthState)

    await waitFor(() =>
      expectSnapshot(
        result.current,
        null,
        false,
        'Keycloak SDK (keycloak-js) not installed. Please run: npm install keycloak-js'
      )
    )
    expect(consoleError).toHaveBeenCalled()
    unmount()
    providerModule.resetKeycloakAuth()
  })

  it('reads the current subject and refuses to sign out a replacement actor', async () => {
    const token = { sub: 'keycloak-user' }
    sdk.authenticated = true
    sdk.tokenParsed = token
    sdk.init.mockResolvedValueOnce(true)

    const providerModule = await import('../keycloak')
    const provider = providerModule.createKeycloakProvider()
    const { result, unmount } = renderHook(provider.useAuthState)
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true))
    await expect(provider.readActorId()).resolves.toBe('keycloak-user')

    // The SDK identity changes without a remount.
    token.sub = 'replacement-user'
    await expect(provider.readActorId()).resolves.toBeNull()
    await expect(provider.logout('keycloak-user')).rejects.toMatchObject({
      name: 'SessionActorChangedError',
    })
    expect(sdk.logout).not.toHaveBeenCalled()

    await act(async () => provider.logout('replacement-user'))
    expect(sdk.logout).toHaveBeenCalledOnce()
    await expect(provider.readActorId()).resolves.toBeNull()

    unmount()
    providerModule.resetKeycloakAuth()
  })

  it('signs out when no token remains to compare against', async () => {
    const providerModule = await import('../keycloak')
    const provider = providerModule.createKeycloakProvider()
    const { result, unmount } = renderHook(provider.useAuthState)
    await waitFor(() => expect(result.current.isLoading).toBe(false))

    await act(async () => provider.logout('keycloak-user'))
    expect(sdk.logout).toHaveBeenCalledOnce()

    unmount()
    providerModule.resetKeycloakAuth()
  })
})
