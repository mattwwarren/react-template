import { act, render, renderHook, waitFor } from '@testing-library/react'
import { createElement, Suspense } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHookWithProviders } from '@/test/utils'
import { AuthProvider } from '../context'
import { createAuthProvider } from '../providers'
import { createMockProvider, resetMockAuth } from '../providers/mock'
import type { AuthProviderType } from '../types'
import { useAuth } from '../useAuth'

const SDK_PROVIDERS = ['ory', 'auth0', 'keycloak', 'cognito'] as const
const NEVER_RESOLVES = new Promise<never>(() => {})

function SuspendedChild(): React.ReactElement {
  throw NEVER_RESOLVES
}

// Generated projects install their provider's SDK, so force the load failure here.
function makeProviderUnavailable(providerType: (typeof SDK_PROVIDERS)[number]) {
  vi.resetModules()
  vi.doMock(`../providers/${providerType}`, () => {
    throw new Error('SDK missing')
  })
}

describe('useAuth', () => {
  beforeEach(() => {
    localStorage.clear()
    resetMockAuth()
  })

  afterEach(() => {
    for (const providerType of SDK_PROVIDERS) {
      vi.doUnmock(`../providers/${providerType}`)
    }
    vi.resetModules()
    vi.unstubAllEnvs()
    localStorage.clear()
  })

  it('throws error when used outside AuthProvider', () => {
    // Suppress console.error for expected error
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(() => {
      renderHook(() => useAuth())
    }).toThrow('useAuth must be used within an AuthProvider')

    consoleSpy.mockRestore()
  })

  it('does not start mock auth initialization while creating its provider', () => {
    const timeout = vi.spyOn(globalThis, 'setTimeout')

    try {
      createMockProvider()

      expect(timeout).not.toHaveBeenCalled()
    } finally {
      timeout.mockRestore()
    }
  })

  it('does not warn about an invalid provider during an uncommitted render', () => {
    vi.stubEnv('VITE_AUTH_PROVIDER', 'not-a-provider')
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      render(
        createElement(
          Suspense,
          { fallback: null },
          createElement(AuthProvider, null, createElement(SuspendedChild))
        )
      )

      expect(warning).not.toHaveBeenCalled()
    } finally {
      warning.mockRestore()
    }
  })

  it('returns auth state when inside AuthProvider', async () => {
    const { result } = renderHookWithProviders(() => useAuth())

    // Wait for the async provider to load
    await waitFor(() => {
      expect(result.current).not.toBeNull()
    })

    expect(result.current).toHaveProperty('user')
    expect(result.current).toHaveProperty('isAuthenticated')
    expect(result.current).toHaveProperty('isLoading')
    expect(result.current).toHaveProperty('error')
    expect(result.current).toHaveProperty('login')
    expect(result.current).toHaveProperty('logout')
  })

  it('provides login function', async () => {
    const { result } = renderHookWithProviders(() => useAuth())

    await waitFor(() => {
      expect(result.current).not.toBeNull()
    })

    expect(typeof result.current.login).toBe('function')
  })

  it('provides logout function', async () => {
    const { result } = renderHookWithProviders(() => useAuth())

    await waitFor(() => {
      expect(result.current).not.toBeNull()
    })

    expect(typeof result.current.logout).toBe('function')
  })

  it('has null error by default', async () => {
    const { result } = renderHookWithProviders(() => useAuth())

    await waitFor(() => {
      expect(result.current).not.toBeNull()
    })

    expect(result.current.error).toBeNull()
  })

  it('updates auth state and clears organization selection on logout', async () => {
    const { result } = renderHookWithProviders(() => useAuth())

    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.isAuthenticated).toBe(false)

    await act(async () => {
      result.current.login()
    })

    expect(result.current.isAuthenticated).toBe(true)
    expect(result.current.user?.email).toBe('dev@example.com')
    expect(localStorage.getItem('mock_auth_user')).toContain('dev@example.com')

    localStorage.setItem('selectedOrganizationId', 'selected-organization')
    await act(async () => {
      result.current.logout()
    })

    expect(result.current.isAuthenticated).toBe(false)
    expect(result.current.user).toBeNull()
    expect(localStorage.getItem('mock_auth_user')).toBeNull()
    expect(localStorage.getItem('selectedOrganizationId')).toBeNull()
  })

  it('restores a persisted mock user', async () => {
    const storedUser = {
      id: 'stored-user',
      email: 'stored@example.test',
      name: 'Stored User',
    }
    localStorage.setItem('mock_auth_user', JSON.stringify(storedUser))

    const { result } = renderHookWithProviders(() => useAuth())

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(result.current.user).toEqual(storedUser)
    expect(result.current.isAuthenticated).toBe(true)
  })

  it('accepts an explicit mock provider setting', async () => {
    vi.stubEnv('VITE_AUTH_PROVIDER', 'mock')

    const { result } = renderHookWithProviders(() => useAuth())

    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.isAuthenticated).toBe(false)
  })

  it('falls back to mock auth for an invalid configured provider', async () => {
    vi.stubEnv('VITE_AUTH_PROVIDER', 'not-a-provider')
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const { result } = renderHookWithProviders(() => useAuth())

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(warning).toHaveBeenCalledWith(
      'Invalid VITE_AUTH_PROVIDER: not-a-provider, falling back to mock'
    )
    expect(result.current.isAuthenticated).toBe(false)
    warning.mockRestore()
  })

  it('loads a configured provider asynchronously and falls back when its SDK is missing', async () => {
    makeProviderUnavailable('auth0')
    vi.stubEnv('VITE_AUTH_PROVIDER', 'auth0')
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const { result } = renderHookWithProviders(() => useAuth())

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(result.current.isAuthenticated).toBe(false)
    expect(warning).toHaveBeenCalled()
    warning.mockRestore()
  })

  it.each(SDK_PROVIDERS)(
    'falls back to mock when the optional %s SDK is unavailable',
    async (providerType) => {
      makeProviderUnavailable(providerType)
      const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})

      const provider = await createAuthProvider(providerType)

      expect(warning).toHaveBeenCalled()
      expect(provider.useAuthState).toBeTypeOf('function')
      provider.login()
      expect(localStorage.getItem('mock_auth_user')).toContain('dev@example.com')
      provider.logout()
      expect(localStorage.getItem('mock_auth_user')).toBeNull()

      warning.mockRestore()
    }
  )

  it('creates the explicit mock provider through the provider factory', async () => {
    const provider = await createAuthProvider('mock')

    expect(provider.useAuthState).toBeTypeOf('function')
  })

  it('routes an unknown provider type to mock auth', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const provider = await createAuthProvider('unknown' as AuthProviderType)

    expect(warning).toHaveBeenCalledWith('Unknown auth provider: unknown, falling back to mock')
    expect(provider.useAuthState).toBeTypeOf('function')
    warning.mockRestore()
  })
})
