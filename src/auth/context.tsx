import { useEffect, useMemo, useState } from 'react'
import { AuthContext } from './AuthContext'
import { createAuthProvider, createMockProviderSync } from './providers'
import type { AuthContextValue, AuthProviderImplementation, AuthProviderType } from './types'

const AUTH_PROVIDER_TYPES: AuthProviderType[] = ['mock', 'ory', 'auth0', 'keycloak', 'cognito']

function isAuthProviderType(value: string): value is AuthProviderType {
  return AUTH_PROVIDER_TYPES.includes(value as AuthProviderType)
}

function getAuthProviderType(envValue: string | undefined): AuthProviderType {
  if (!envValue || envValue === 'mock') {
    return 'mock'
  }
  if (isAuthProviderType(envValue)) {
    return envValue
  }
  return 'mock'
}

interface AuthProviderProps {
  children: React.ReactNode
}

/**
 * Internal component that renders once provider is loaded.
 * Separated to ensure hooks are called unconditionally.
 */
function AuthProviderContent({
  provider,
  children,
}: {
  provider: AuthProviderImplementation
  children: React.ReactNode
}): React.ReactElement {
  const authState = provider.useAuthState()

  const value: AuthContextValue = useMemo(
    () => ({
      ...authState,
      login: provider.login,
      logout: provider.logout,
    }),
    [authState, provider.login, provider.logout]
  )

  const content = <AuthContext.Provider value={value}>{children}</AuthContext.Provider>

  // Wrap in provider-specific wrapper if needed (e.g., Auth0Provider)
  if (provider.wrapper) {
    const Wrapper = provider.wrapper
    return <Wrapper>{content}</Wrapper>
  }

  return content
}

/**
 * Auth provider that wraps the app and provides authentication state.
 * Provider type is determined by VITE_AUTH_PROVIDER environment variable.
 * Mock provider loads synchronously; other providers load asynchronously.
 */
export function AuthProvider({ children }: AuthProviderProps): React.ReactElement {
  const envProviderType = import.meta.env.VITE_AUTH_PROVIDER as string | undefined
  const providerType = getAuthProviderType(envProviderType)

  useEffect(() => {
    if (envProviderType && !isAuthProviderType(envProviderType)) {
      console.warn(`Invalid VITE_AUTH_PROVIDER: ${envProviderType}, falling back to mock`)
    }
  }, [envProviderType])

  // Mock provider is always bundled and can be loaded synchronously
  // This avoids a loading flash for the most common case (development)
  const [provider, setProvider] = useState<AuthProviderImplementation | null>(() =>
    providerType === 'mock' ? createMockProviderSync() : null
  )

  useEffect(() => {
    // Skip async loading if we already have the mock provider
    if (providerType === 'mock') return

    let mounted = true

    createAuthProvider(providerType).then((loadedProvider) => {
      if (mounted) {
        setProvider(loadedProvider)
      }
    })

    return () => {
      mounted = false
    }
  }, [providerType])

  // Show loading state while non-mock provider is being loaded
  if (!provider) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    )
  }

  return <AuthProviderContent provider={provider}>{children}</AuthProviderContent>
}
