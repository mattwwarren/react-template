import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AuthState } from '../../types'

interface AuthSession {
  tokens?: {
    idToken?: {
      payload: {
        sub: string
        email?: string
        name?: string
        'cognito:username'?: string
      }
    }
  }
}

interface HubEvent {
  payload: { event: string }
}

const sdk = vi.hoisted(() => ({
  configure: vi.fn<(config: { Auth: { Cognito: Record<string, unknown> } }) => void>(),
  fetchAuthSession: vi.fn<() => Promise<AuthSession>>(),
  signInWithRedirect: vi.fn<() => Promise<void>>(),
  signOut: vi.fn<() => Promise<void>>(),
  listen: vi.fn<(channel: string, callback: (data: HubEvent) => void) => () => void>(),
  unsubscribe: vi.fn<() => void>(),
}))

const hub = vi.hoisted(() => ({
  listener: null as ((data: HubEvent) => void) | null,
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

function registerSdkMocks(): void {
  vi.doMock('aws-amplify', () => ({ Amplify: { configure: sdk.configure } }))
  vi.doMock('aws-amplify/auth', () => ({
    fetchAuthSession: sdk.fetchAuthSession,
    signInWithRedirect: sdk.signInWithRedirect,
    signOut: sdk.signOut,
  }))
  vi.doMock('aws-amplify/utils', () => ({ Hub: { listen: sdk.listen } }))
}

function emit(event: string): void {
  hub.listener?.({ payload: { event } })
}

beforeEach(async () => {
  vi.resetModules()
  vi.resetAllMocks()
  hub.listener = null
  sdk.fetchAuthSession.mockResolvedValue({})
  sdk.signInWithRedirect.mockResolvedValue()
  sdk.signOut.mockResolvedValue()
  sdk.listen.mockImplementation((_channel, callback) => {
    hub.listener = callback
    return sdk.unsubscribe
  })
  vi.stubEnv('VITE_COGNITO_REGION', 'us-east-1')
  vi.stubEnv('VITE_COGNITO_USER_POOL_ID', 'us-east-1_example')
  vi.stubEnv('VITE_COGNITO_CLIENT_ID', 'react-client')
  vi.stubEnv('VITE_COGNITO_DOMAIN', 'login.example.test')
  localStorage.clear()
  registerSdkMocks()
  // Load the mocked modules before a test imports the provider. With the SDK installed,
  // the provider's own cold dynamic imports were seen calling the real fetchAuthSession.
  await import('aws-amplify')
  await import('aws-amplify/auth')
  await import('aws-amplify/utils')
})

afterEach(() => {
  restoreLocation?.()
  vi.doUnmock('aws-amplify')
  vi.doUnmock('aws-amplify/auth')
  vi.doUnmock('aws-amplify/utils')
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('Cognito provider', () => {
  it('holds initial loading, maps a sparse session, and delegates actions', async () => {
    let releaseSession: ((value: AuthSession) => void) | undefined
    sdk.fetchAuthSession.mockReturnValueOnce(
      new Promise((resolve) => {
        releaseSession = resolve
      })
    )

    const providerModule = await import('../cognito')
    const provider = providerModule.createCognitoProvider()
    const { result, unmount } = renderHook(provider.useAuthState)

    expectSnapshot(result.current, null, true, null)
    await waitFor(() => expect(sdk.listen).toHaveBeenCalledWith('auth', expect.any(Function)))
    expect(sdk.configure).toHaveBeenCalledWith({
      Auth: {
        Cognito: {
          userPoolId: 'us-east-1_example',
          userPoolClientId: 'react-client',
          loginWith: {
            oauth: {
              domain: 'login.example.test',
              scopes: ['openid', 'email', 'profile'],
              redirectSignIn: [`${window.location.origin}/auth/callback`],
              redirectSignOut: [window.location.origin],
              responseType: 'code',
            },
          },
        },
      },
    })

    await act(async () => {
      releaseSession?.({
        tokens: { idToken: { payload: { sub: 'cognito-user', email: 'pat@example.test' } } },
      })
    })
    await waitFor(() =>
      expectSnapshot(
        result.current,
        { id: 'cognito-user', email: 'pat@example.test', name: 'pat' },
        false,
        null
      )
    )

    await act(async () => provider.login())
    expect(sdk.signInWithRedirect).toHaveBeenCalledOnce()
    await act(async () => provider.logout())
    expect(sdk.signOut).toHaveBeenCalledOnce()
    expectSnapshot(result.current, null, false, null)

    unmount()
    expect(sdk.unsubscribe).toHaveBeenCalledOnce()
    providerModule.resetCognitoAuth()
  })

  it('clears an authenticated user when the Hub reports signedOut', async () => {
    sdk.fetchAuthSession.mockResolvedValueOnce({
      tokens: { idToken: { payload: { sub: 'cognito-user', email: 'pat@example.test' } } },
    })

    const providerModule = await import('../cognito')
    const provider = providerModule.createCognitoProvider()
    const { result, unmount } = renderHook(provider.useAuthState)
    await waitFor(() => expect(sdk.listen).toHaveBeenCalledOnce())
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true))

    await act(async () => emit('signedOut'))
    expectSnapshot(result.current, null, false, null)
    expect(sdk.signOut).not.toHaveBeenCalled()

    unmount()
    providerModule.resetCognitoAuth()
  })

  it('leaves no listener registered when unmounted before the utils import settles', async () => {
    const providerModule = await import('../cognito')
    const provider = providerModule.createCognitoProvider()
    renderHook(provider.useAuthState).unmount()

    // A second mount registers only after the first mount's import has settled.
    const { unmount } = renderHook(provider.useAuthState)
    await waitFor(() => expect(sdk.listen).toHaveBeenCalled())
    unmount()

    expect(sdk.listen).toHaveBeenCalledOnce()
    expect(sdk.unsubscribe).toHaveBeenCalledOnce()
    providerModule.resetCognitoAuth()
  })

  it('treats no current user as signed out, surfaces errors, then recovers and handles session loss', async () => {
    sdk.fetchAuthSession
      .mockRejectedValueOnce(new Error('No current user'))
      .mockRejectedValueOnce(new Error('Amplify session service unavailable'))
      .mockResolvedValueOnce({
        tokens: {
          idToken: {
            payload: { sub: 'cognito-user', name: 'Cognito User' },
          },
        },
      })
      .mockResolvedValueOnce({})

    const providerModule = await import('../cognito')
    const provider = providerModule.createCognitoProvider()
    const { result, unmount } = renderHook(provider.useAuthState)
    await waitFor(() => expect(sdk.listen).toHaveBeenCalledOnce())
    await waitFor(() => expectSnapshot(result.current, null, false, null))

    await act(async () => emit('signedIn'))
    await waitFor(() =>
      expectSnapshot(result.current, null, false, 'Amplify session service unavailable')
    )

    await act(async () => emit('signedIn'))
    await waitFor(() =>
      expectSnapshot(
        result.current,
        { id: 'cognito-user', email: '', name: 'Cognito User' },
        false,
        null
      )
    )

    await act(async () => emit('signedIn'))
    await waitFor(() => expectSnapshot(result.current, null, false, null))
    unmount()
    providerModule.resetCognitoAuth()
  })

  it('uses hosted UI fallbacks when SDK actions reject and clears the user on logout failure', async () => {
    sdk.fetchAuthSession.mockResolvedValueOnce({
      tokens: { idToken: { payload: { sub: 'cognito-user', 'cognito:username': 'pat' } } },
    })
    sdk.signInWithRedirect.mockRejectedValueOnce(new Error('redirect unavailable'))
    sdk.signOut.mockRejectedValueOnce(new Error('sign out unavailable'))

    const providerModule = await import('../cognito')
    const provider = providerModule.createCognitoProvider()
    const { result, unmount } = renderHook(provider.useAuthState)
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true))

    const currentLocation = stubLocation('https://app.example.test/dashboard')
    await act(async () => provider.login())
    expect(currentLocation.href).toBe(
      `https://login.example.test/login?client_id=react-client&response_type=code&scope=openid+email+profile&redirect_uri=${encodeURIComponent(`${window.location.origin}/auth/callback`)}`
    )

    await act(async () => provider.logout())
    expect(currentLocation.href).toBe(
      `https://login.example.test/logout?client_id=react-client&logout_uri=${encodeURIComponent(window.location.origin)}`
    )
    expectSnapshot(result.current, null, false, null)

    unmount()
    providerModule.resetCognitoAuth()
  })

  it('does not add hosted UI configuration when no domain is configured', async () => {
    vi.stubEnv('VITE_COGNITO_DOMAIN', '')
    const providerModule = await import('../cognito')
    const provider = providerModule.createCognitoProvider()
    const { result, unmount } = renderHook(provider.useAuthState)
    await waitFor(() => expectSnapshot(result.current, null, false, null))
    expect(sdk.configure).toHaveBeenCalledWith({
      Auth: { Cognito: { userPoolId: 'us-east-1_example', userPoolClientId: 'react-client' } },
    })

    sdk.signInWithRedirect.mockRejectedValueOnce(new Error('redirect unavailable'))
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    await act(async () => provider.login())
    expect(consoleError).toHaveBeenCalledWith('Cognito domain not configured for hosted UI login')

    sdk.signOut.mockRejectedValueOnce(new Error('sign out unavailable'))
    await act(async () => provider.logout())
    expectSnapshot(result.current, null, false, null)
    unmount()
    providerModule.resetCognitoAuth()
  })

  it('reports an Amplify session boundary failure through public state', async () => {
    sdk.fetchAuthSession.mockRejectedValueOnce(new Error('aws-amplify session unavailable'))

    const providerModule = await import('../cognito')
    const provider = providerModule.createCognitoProvider()
    const { result, unmount } = renderHook(provider.useAuthState)

    await waitFor(() =>
      expectSnapshot(
        result.current,
        null,
        false,
        'AWS Amplify SDK not installed. Please run: npm install aws-amplify @aws-amplify/auth'
      )
    )
    expect(sdk.fetchAuthSession).toHaveBeenCalledOnce()
    unmount()
    providerModule.resetCognitoAuth()
  })

  it('reads the current subject and reports replaced, missing or unverifiable sessions', async () => {
    const sessionFor = (sub: string): AuthSession => ({ tokens: { idToken: { payload: { sub } } } })
    sdk.fetchAuthSession.mockResolvedValue(sessionFor('cognito-user'))

    const providerModule = await import('../cognito')
    const provider = providerModule.createCognitoProvider()
    const { result, unmount } = renderHook(provider.useAuthState)
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true))
    await expect(provider.readActorId()).resolves.toBe('cognito-user')

    sdk.fetchAuthSession.mockResolvedValueOnce(sessionFor('replacement-user'))
    await expect(provider.readActorId()).resolves.toBeNull()
    sdk.fetchAuthSession.mockResolvedValueOnce({})
    await expect(provider.readActorId()).resolves.toBeNull()
    sdk.fetchAuthSession.mockRejectedValueOnce(new Error('No current user'))
    await expect(provider.readActorId()).resolves.toBeNull()
    sdk.fetchAuthSession.mockRejectedValueOnce(new Error('session check unavailable'))
    await expect(provider.readActorId()).rejects.toThrow('session check unavailable')

    unmount()
    providerModule.resetCognitoAuth()
  })

  it('signs out only the confirmed actor and keeps a failed sign-out reportable', async () => {
    vi.stubEnv('VITE_COGNITO_DOMAIN', '')
    sdk.fetchAuthSession.mockResolvedValue({
      tokens: { idToken: { payload: { sub: 'cognito-user' } } },
    })

    const providerModule = await import('../cognito')
    const provider = providerModule.createCognitoProvider()
    const { result, unmount } = renderHook(provider.useAuthState)
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true))

    await act(async () => provider.logout('replacement-user'))
    expect(sdk.signOut).not.toHaveBeenCalled()

    sdk.signOut.mockRejectedValueOnce(new Error('sign out unavailable'))
    await act(async () => {
      await expect(provider.logout('cognito-user')).rejects.toThrow('sign out unavailable')
    })
    expect(result.current.isAuthenticated).toBe(true)
    expect(result.current.error).toBe('Sign out could not be completed.')

    await act(async () => provider.logout('cognito-user'))
    expect(result.current.isAuthenticated).toBe(false)
    await expect(provider.readActorId()).resolves.toBeNull()

    unmount()
    providerModule.resetCognitoAuth()
  })
})
