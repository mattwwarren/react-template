import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AuthContext } from './AuthContext'
import { writeConsentNotice } from './consentNotice'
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
  const queryClient = useQueryClient()
  const actorId = authState.user?.id ?? null
  const previousActorId = useRef(actorId)

  useEffect(() => {
    if (previousActorId.current === actorId) return
    const previousActor = previousActorId.current
    previousActorId.current = actorId
    if (previousActor === null) return
    void (async () => {
      const isPriorActorQuery = (query: { queryKey: readonly unknown[] }): boolean => {
        const root = query.queryKey[0]
        if (root === 'users' || root === 'organizations') return query.queryKey[2] !== actorId
        return root === 'memberships' || root === 'documents'
      }
      await queryClient.cancelQueries({ predicate: isPriorActorQuery })
      queryClient.removeQueries({ predicate: isPriorActorQuery })
    })()
  }, [actorId, queryClient])

  // A message about one session's confirmation must not greet the next sign-in. Cleared on both
  // edges: a request still in flight can write one after sign-out. An actor change keeps it.
  const isSignedOut = !authState.isLoading && !authState.isAuthenticated
  const clearedWhileSignedOut = useRef<boolean | null>(null)
  useEffect(() => {
    if (clearedWhileSignedOut.current === isSignedOut) return
    clearedWhileSignedOut.current = isSignedOut
    writeConsentNotice('')
  }, [isSignedOut])

  const value: AuthContextValue = useMemo(
    () => ({
      ...authState,
      login: provider.login,
      logout: provider.logout,
      readActorId: provider.readActorId,
    }),
    [authState, provider.login, provider.logout, provider.readActorId]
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
  }, [])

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
