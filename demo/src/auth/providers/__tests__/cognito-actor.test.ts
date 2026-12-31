import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SIGN_OUT_FAILED } from '../../signOutAttempt'

interface AuthSession {
  tokens?: { idToken?: { payload: { sub: string } } }
}

const sdk = vi.hoisted(() => ({
  configure: vi.fn<(config: unknown) => void>(),
  fetchAuthSession: vi.fn<() => Promise<AuthSession>>(),
  signOut: vi.fn<() => Promise<void>>(),
}))

beforeEach(async () => {
  vi.resetModules()
  vi.resetAllMocks()
  sdk.fetchAuthSession.mockResolvedValue({})
  sdk.signOut.mockResolvedValue()
  vi.stubEnv('VITE_COGNITO_REGION', 'us-east-1')
  vi.stubEnv('VITE_COGNITO_USER_POOL_ID', 'us-east-1_example')
  vi.stubEnv('VITE_COGNITO_CLIENT_ID', 'react-client')
  vi.stubEnv('VITE_COGNITO_DOMAIN', 'login.example.test')
  localStorage.clear()
  vi.doMock('aws-amplify', () => ({ Amplify: { configure: sdk.configure } }))
  vi.doMock('aws-amplify/auth', () => ({
    fetchAuthSession: sdk.fetchAuthSession,
    signOut: sdk.signOut,
  }))
  vi.doMock('aws-amplify/utils', () => ({ Hub: { listen: () => () => {} } }))
  await import('aws-amplify')
  await import('aws-amplify/auth')
  await import('aws-amplify/utils')
})

afterEach(() => {
  vi.doUnmock('aws-amplify')
  vi.doUnmock('aws-amplify/auth')
  vi.doUnmock('aws-amplify/utils')
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('Cognito provider current actor', () => {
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

  it.each([
    ['holds no ID token', () => Promise.resolve({})],
    ['has no current user', () => Promise.reject(new Error('No current user'))],
  ])('treats a guarded sign-out as done when the session %s', async (_label, ended) => {
    vi.stubEnv('VITE_COGNITO_DOMAIN', '')
    sdk.fetchAuthSession.mockResolvedValueOnce({
      tokens: { idToken: { payload: { sub: 'cognito-user' } } },
    })

    const providerModule = await import('../cognito')
    const provider = providerModule.createCognitoProvider()
    const { result, unmount } = renderHook(provider.useAuthState)
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true))

    sdk.fetchAuthSession.mockImplementationOnce(ended)
    sdk.signOut.mockRejectedValueOnce(new Error('sign out unavailable'))
    await act(async () => provider.logout('cognito-user'))

    expect(sdk.signOut).toHaveBeenCalledOnce()
    expect(result.current).toMatchObject({ user: null, isLoading: false, error: null })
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

    await expect(provider.logout('replacement-user')).rejects.toMatchObject({
      name: 'SessionActorChangedError',
    })
    expect(sdk.signOut).not.toHaveBeenCalled()

    sdk.signOut.mockRejectedValueOnce(new Error('sign out unavailable'))
    await act(async () => {
      await expect(provider.logout('cognito-user')).rejects.toThrow('sign out unavailable')
    })
    expect(result.current.isAuthenticated).toBe(true)
    expect(result.current.error).toBe(SIGN_OUT_FAILED)

    await act(async () => provider.logout('cognito-user'))
    expect(result.current.isAuthenticated).toBe(false)
    await expect(provider.readActorId()).resolves.toBeNull()

    unmount()
    providerModule.resetCognitoAuth()
  })

  it.each([
    [
      'the live session cannot be read',
      () => sdk.fetchAuthSession.mockRejectedValueOnce(new Error('session check unavailable')),
      'session check unavailable',
      0,
    ],
    [
      'the SDK sign-out fails',
      () => sdk.signOut.mockRejectedValueOnce(new Error('sign out unavailable')),
      'sign out unavailable',
      1,
    ],
  ])(
    'keeps a guarded sign-out retryable with a hosted domain when %s',
    async (_label, fail, message, signOutCalls) => {
      sdk.fetchAuthSession.mockResolvedValue({
        tokens: { idToken: { payload: { sub: 'cognito-user' } } },
      })

      const providerModule = await import('../cognito')
      const provider = providerModule.createCognitoProvider()
      const { result, unmount } = renderHook(provider.useAuthState)
      await waitFor(() => expect(result.current.isAuthenticated).toBe(true))

      fail()
      await act(async () => {
        await expect(provider.logout('cognito-user')).rejects.toThrow(message)
      })
      expect(sdk.signOut).toHaveBeenCalledTimes(signOutCalls)
      expect(result.current.isAuthenticated).toBe(true)
      expect(result.current.error).toBe(SIGN_OUT_FAILED)

      unmount()
      providerModule.resetCognitoAuth()
    }
  )

  it('is the demo actor to the mock backend while signed in, and nobody after sign-out', async () => {
    sdk.fetchAuthSession.mockResolvedValue({
      tokens: { idToken: { payload: { sub: 'unrelated-cognito-subject' } } },
    })
    const providerModule = await import('../cognito')
    const provider = providerModule.createCognitoProvider()
    const { result, unmount } = renderHook(provider.useAuthState)
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true))

    const read = async () => {
      const response = await fetch(`${window.location.origin}/api/organizations?page=1&size=1`)
      const body = (await response.json()) as { items: Array<{ caller_role: string | null }> }
      return body.items[0]?.caller_role
    }
    await expect(read()).resolves.toBe('owner')

    await act(async () => provider.logout())
    await expect(read()).resolves.toBeNull()
    const refused = await fetch(`${window.location.origin}/api/users/me/disable`, {
      method: 'POST',
    })
    expect(refused.status).toBe(401)

    unmount()
    providerModule.resetCognitoAuth()
  })
})
