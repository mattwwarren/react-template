import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readSessionRevision } from '../../sessionRevision'
import { SIGN_OUT_FAILED } from '../../signOutAttempt'

const sdk = vi.hoisted(() => ({
  toSession: vi.fn<() => Promise<unknown>>(),
  createBrowserLogoutFlow: vi.fn<() => Promise<{ logout_url: string }>>(),
}))

function session(id: string) {
  return { identity: { id, traits: { email: `${id}@example.test` } } }
}

function ended() {
  return Object.assign(new Error('session ended'), { response: { status: 401 } })
}

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  vi.stubEnv('VITE_ORY_SDK_URL', 'https://ory.example.test')
  localStorage.clear()
  vi.doMock('@ory/client-fetch', () => ({
    Configuration: class {},
    FrontendApi: class {
      toSession(): Promise<unknown> {
        return sdk.toSession()
      }

      createBrowserLogoutFlow(): Promise<{ logout_url: string }> {
        return sdk.createBrowserLogoutFlow()
      }
    },
  }))
})

afterEach(() => {
  vi.doUnmock('@ory/client-fetch')
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  localStorage.clear()
})

async function signedIn() {
  sdk.toSession.mockResolvedValueOnce(session('ory-user'))
  const providerModule = await import('../ory')
  const provider = providerModule.createOryProvider()
  const view = renderHook(provider.useAuthState)
  await waitFor(() => expect(view.result.current.user?.id).toBe('ory-user'))
  const done = () => {
    view.unmount()
    providerModule.resetOryAuth()
  }
  return { provider, providerModule, result: view.result, done }
}

describe('Ory provider current actor', () => {
  it('reads the live session and reports a replaced or unreadable one', async () => {
    const { provider, done } = await signedIn()

    sdk.toSession.mockResolvedValueOnce(session('ory-user'))
    await expect(provider.readActorId()).resolves.toBe('ory-user')
    sdk.toSession.mockResolvedValueOnce(session('replacement-user'))
    await expect(provider.readActorId()).resolves.toBeNull()
    sdk.toSession.mockRejectedValueOnce(ended())
    await expect(provider.readActorId()).rejects.toThrow('session ended')
    done()
  })

  it('clears local state when the guarded session has already ended', async () => {
    const { provider, result, done } = await signedIn()
    localStorage.setItem('selectedOrganizationId', 'org-1')
    sdk.toSession.mockRejectedValueOnce(ended())

    await act(async () => provider.logout('ory-user'))

    expect(result.current).toMatchObject({ user: null, isLoading: false, error: null })
    expect(localStorage.getItem('selectedOrganizationId')).toBeNull()
    expect(sdk.createBrowserLogoutFlow).not.toHaveBeenCalled()
    done()
  })

  it('refuses to sign out a different actor and reports them as signed in', async () => {
    const { provider, result, done } = await signedIn()
    localStorage.setItem('selectedOrganizationId', 'org-1')
    sdk.toSession.mockResolvedValueOnce(session('replacement-user'))

    await act(async () => {
      await expect(provider.logout('ory-user')).rejects.toMatchObject({
        name: 'SessionActorChangedError',
      })
    })

    expect(result.current).toMatchObject({ isLoading: false, error: null })
    expect(result.current.user?.id).toBe('replacement-user')
    expect(localStorage.getItem('selectedOrganizationId')).toBe('org-1')
    expect(sdk.createBrowserLogoutFlow).not.toHaveBeenCalled()
    done()
  })

  it('keeps the user and rejects when the guarded sign-out cannot be completed', async () => {
    const { provider, result, done } = await signedIn()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    sdk.toSession.mockRejectedValueOnce(new Error('unavailable'))

    await act(async () => {
      await expect(provider.logout('ory-user')).rejects.toThrow(SIGN_OUT_FAILED)
    })

    expect(result.current.user?.id).toBe('ory-user')
    expect(result.current.error).toBe(SIGN_OUT_FAILED)
    done()
  })

  it('advances the session revision on an actor change and not on an unchanged check', async () => {
    const { providerModule, done } = await signedIn()
    const signedInRevision = readSessionRevision()

    sdk.toSession.mockResolvedValueOnce(session('ory-user'))
    await act(async () => providerModule.recheckOrySession())
    expect(readSessionRevision()).toBe(signedInRevision)

    sdk.toSession.mockResolvedValueOnce(session('replacement-user'))
    await act(async () => providerModule.recheckOrySession())
    expect(readSessionRevision()).not.toBe(signedInRevision)
    done()
  })
})
