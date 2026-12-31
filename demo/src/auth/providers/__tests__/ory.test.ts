import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AuthState } from '../../types'

interface OrySession {
  identity: {
    id: string
    traits: {
      email: string
      name?: { first?: string; last?: string }
    }
  }
}

interface OryOptions {
  basePath: string
  credentials?: string
  headers?: Record<string, string>
}

const sdk = vi.hoisted(() => ({
  toSession: vi.fn<() => Promise<OrySession>>(),
  createBrowserLogoutFlow: vi.fn<() => Promise<{ logout_url: string }>>(),
  configurations: [] as OryOptions[],
  clientUnavailable: false,
}))

const SDK_URL = 'https://ory.example.test'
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

function session(id: string, email: string, name?: { first?: string; last?: string }): OrySession {
  return { identity: { id, traits: { email, ...(name ? { name } : {}) } } }
}

function registerSdkMock(): void {
  vi.doMock('@ory/client-fetch', () => ({
    Configuration: class {
      constructor(options: OryOptions) {
        sdk.configurations.push(options)
      }
    },
    FrontendApi: class {
      constructor() {
        if (sdk.clientUnavailable) throw new Error("Cannot find module '@ory/client-fetch'")
      }

      toSession(): Promise<OrySession> {
        return sdk.toSession()
      }

      createBrowserLogoutFlow(): Promise<{ logout_url: string }> {
        return sdk.createBrowserLogoutFlow()
      }
    },
  }))
}

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  sdk.configurations.length = 0
  sdk.clientUnavailable = false
  vi.stubEnv('VITE_ORY_SDK_URL', SDK_URL)
  localStorage.clear()
  registerSdkMock()
})

afterEach(() => {
  restoreLocation?.()
  vi.doUnmock('@ory/client-fetch')
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('Ory provider', () => {
  it('holds initial loading, maps a session, and redirects login with the current URL', async () => {
    let releaseSession: ((value: OrySession) => void) | undefined
    sdk.toSession.mockReturnValueOnce(
      new Promise((resolve) => {
        releaseSession = resolve
      })
    )

    const providerModule = await import('../ory')
    const provider = providerModule.createOryProvider()
    const { result, unmount } = renderHook(provider.useAuthState)

    expectSnapshot(result.current, null, true, null)
    await waitFor(() => expect(sdk.toSession).toHaveBeenCalledOnce())
    expect(sdk.configurations).toEqual([
      { basePath: SDK_URL, credentials: 'include', headers: { Accept: 'application/json' } },
    ])

    await act(async () => {
      releaseSession?.(session('ory-user', 'person@example.test', { first: 'Pat', last: 'Lee' }))
    })
    await waitFor(() =>
      expectSnapshot(
        result.current,
        { id: 'ory-user', email: 'person@example.test', name: 'Pat Lee' },
        false,
        null
      )
    )

    const startingUrl = 'https://app.example.test/auth/return?team=blue'
    const currentLocation = stubLocation(startingUrl)
    await act(async () => provider.login())
    expect(currentLocation.href).toBe(
      `${SDK_URL}/self-service/login/browser?return_to=${encodeURIComponent(startingUrl)}`
    )

    unmount()
    providerModule.resetOryAuth()
  })

  it('keeps 401 quiet, surfaces other failures, and clears an error after recovery', async () => {
    sdk.toSession
      .mockRejectedValueOnce(
        Object.assign(new Error('session absent'), { response: { status: 401 } })
      )
      .mockRejectedValueOnce(new Error('Ory session service unavailable'))
      .mockResolvedValueOnce(session('ory-user', 'fallback@example.test'))

    const providerModule = await import('../ory')
    const provider = providerModule.createOryProvider()
    const first = renderHook(provider.useAuthState)
    await waitFor(() => expectSnapshot(first.result.current, null, false, null))
    first.unmount()

    await act(async () => {
      providerModule.resetOryAuth()
      providerModule.createOryProvider()
    })
    const second = renderHook(provider.useAuthState)
    await waitFor(() =>
      expectSnapshot(
        second.result.current,
        null,
        false,
        'We could not verify your Ory session. Try again.'
      )
    )
    second.unmount()

    providerModule.resetOryAuth()
    providerModule.createOryProvider()
    const recovered = renderHook(provider.useAuthState)
    await waitFor(() =>
      expectSnapshot(
        recovered.result.current,
        { id: 'ory-user', email: 'fallback@example.test', name: 'fallback' },
        false,
        null
      )
    )
    recovered.unmount()
    providerModule.resetOryAuth()
  })

  it('clears organization selection on logout and clears local user when logout fails', async () => {
    sdk.toSession.mockResolvedValueOnce(session('ory-user', 'person@example.test'))
    sdk.createBrowserLogoutFlow
      .mockRejectedValueOnce(new Error('logout flow unavailable'))
      .mockResolvedValueOnce({ logout_url: 'https://ory.example.test/logout/finish' })
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    const providerModule = await import('../ory')
    const provider = providerModule.createOryProvider()
    const { result, unmount } = renderHook(provider.useAuthState)
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true))

    localStorage.setItem('selectedOrganizationId', 'org-1')
    await act(async () => provider.logout())
    expect(localStorage.getItem('selectedOrganizationId')).toBeNull()
    expectSnapshot(result.current, null, false, 'Sign out could not be completed.')
    expect(consoleError).toHaveBeenCalledWith('Ory logout failed')

    const currentLocation = stubLocation('https://app.example.test/home')
    await act(async () => provider.logout())
    expect(currentLocation.href).toBe('https://ory.example.test/logout/finish')
    expect(sdk.createBrowserLogoutFlow).toHaveBeenCalledTimes(2)

    unmount()
    providerModule.resetOryAuth()
  })

  it('ends signed out without an error when a later session check returns 401', async () => {
    sdk.toSession
      .mockResolvedValueOnce(session('ory-user', 'person@example.test'))
      .mockRejectedValueOnce(
        Object.assign(new Error('session expired'), { response: { status: 401 } })
      )

    const providerModule = await import('../ory')
    const provider = providerModule.createOryProvider()
    const first = renderHook(provider.useAuthState)
    await waitFor(() => expect(first.result.current.isAuthenticated).toBe(true))
    first.unmount()

    providerModule.resetOryAuth()
    providerModule.createOryProvider()
    const second = renderHook(provider.useAuthState)
    await waitFor(() => expectSnapshot(second.result.current, null, false, null))
    expect(sdk.toSession).toHaveBeenCalledTimes(2)

    second.unmount()
    providerModule.resetOryAuth()
  })

  it('clears organization selection and redirects when an authenticated user logs out', async () => {
    sdk.toSession.mockResolvedValueOnce(session('ory-user', 'person@example.test'))
    sdk.createBrowserLogoutFlow.mockResolvedValueOnce({
      logout_url: 'https://ory.example.test/logout/finish',
    })

    const providerModule = await import('../ory')
    const provider = providerModule.createOryProvider()
    const { result, unmount } = renderHook(provider.useAuthState)
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true))

    localStorage.setItem('selectedOrganizationId', 'org-1')
    const currentLocation = stubLocation('https://app.example.test/home')
    await act(async () => provider.logout())
    expect(localStorage.getItem('selectedOrganizationId')).toBeNull()
    expect(currentLocation.href).toBe('https://ory.example.test/logout/finish')

    unmount()
    providerModule.resetOryAuth()
  })

  it('reports the optional SDK as unavailable when SDK loading fails', async () => {
    sdk.clientUnavailable = true
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    const providerModule = await import('../ory')
    const provider = providerModule.createOryProvider()
    const { result, unmount } = renderHook(provider.useAuthState)

    await waitFor(() =>
      expectSnapshot(result.current, null, false, 'Ory authentication is unavailable.')
    )
    expect(consoleError).toHaveBeenCalledWith('Ory client initialization failed')
    unmount()
    providerModule.resetOryAuth()
  })

  it('routes local Ory login to the local sign-in screen and exposes session rechecks', async () => {
    vi.stubEnv('VITE_AUTH_PROVIDER', 'ory')
    vi.stubEnv('VITE_ORY_HOSTED_UI', 'false')
    stubLocation('https://app.example.test/users?tab=active')

    const providerModule = await import('../ory')
    const provider = providerModule.createOryProvider()
    const { unmount } = renderHook(provider.useAuthState)

    await act(async () => provider.login())
    expect(window.location.href).toBe('/login')
    expect(providerModule.recheckOrySession).toBeTypeOf('function')

    unmount()
    providerModule.resetOryAuth()
  })

  it('keeps the newest session result when two checks finish out of order', async () => {
    const pending: Array<{
      resolve: (value: OrySession) => void
      reject: (reason: Error) => void
    }> = []
    sdk.toSession.mockImplementation(
      () => new Promise((resolve, reject) => pending.push({ resolve, reject }))
    )

    const providerModule = await import('../ory')
    const provider = providerModule.createOryProvider()
    const { result, unmount } = renderHook(provider.useAuthState)
    await waitFor(() => expect(pending).toHaveLength(1))

    let newest: ReturnType<typeof providerModule.recheckOrySession> | undefined
    await act(async () => {
      newest = providerModule.recheckOrySession()
      await waitFor(() => expect(pending).toHaveLength(2))
    })
    await act(async () => {
      pending[1]?.resolve(session('latest-user', 'latest@example.test'))
      await newest
    })
    expectSnapshot(
      result.current,
      { id: 'latest-user', email: 'latest@example.test', name: 'latest' },
      false,
      null
    )

    await act(async () => {
      pending[0]?.reject(Object.assign(new Error('late signed out'), { response: { status: 401 } }))
      await Promise.resolve()
    })
    expectSnapshot(
      result.current,
      { id: 'latest-user', email: 'latest@example.test', name: 'latest' },
      false,
      null
    )
    unmount()
    providerModule.resetOryAuth()
  })

  it('prevents a pending session response from restoring a user after logout', async () => {
    let releaseSession: ((value: OrySession) => void) | undefined
    sdk.toSession.mockReturnValueOnce(
      new Promise((resolve) => {
        releaseSession = resolve
      })
    )
    sdk.createBrowserLogoutFlow.mockResolvedValueOnce({
      logout_url: 'https://ory.example.test/logout',
    })

    const providerModule = await import('../ory')
    const provider = providerModule.createOryProvider()
    const { result, unmount } = renderHook(provider.useAuthState)
    await waitFor(() => expect(sdk.toSession).toHaveBeenCalledOnce())
    stubLocation('https://app.example.test/home')
    await act(async () => provider.logout())
    expectSnapshot(result.current, null, false, null)
    await act(async () => {
      releaseSession?.(session('stale-user', 'stale@example.test'))
      await Promise.resolve()
    })
    expectSnapshot(result.current, null, false, null)
    unmount()
    providerModule.resetOryAuth()
  })

  it('keeps a pre-reset result from overwriting the new initialization check', async () => {
    const pending: Array<{ resolve: (value: OrySession) => void }> = []
    sdk.toSession.mockImplementation(() => new Promise((resolve) => pending.push({ resolve })))

    const providerModule = await import('../ory')
    const provider = providerModule.createOryProvider()
    const { result, unmount } = renderHook(provider.useAuthState)
    await waitFor(() => expect(pending).toHaveLength(1))

    await act(async () => {
      providerModule.resetOryAuth()
      providerModule.createOryProvider()
    })
    await waitFor(() => expect(pending).toHaveLength(2))
    await act(async () => {
      pending[0]?.resolve(session('old-user', 'old@example.test'))
      await Promise.resolve()
    })
    expectSnapshot(result.current, null, true, null)

    await act(async () => {
      pending[1]?.resolve(session('new-user', 'new@example.test'))
      await Promise.resolve()
    })
    expectSnapshot(
      result.current,
      { id: 'new-user', email: 'new@example.test', name: 'new' },
      false,
      null
    )
    unmount()
    providerModule.resetOryAuth()
  })
})
