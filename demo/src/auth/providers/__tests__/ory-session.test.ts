import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface Pending {
  resolve: (value: unknown) => void
  reject: (reason: unknown) => void
}

const sdk = vi.hoisted(() => ({
  toSession: vi.fn<() => Promise<unknown>>(),
  createBrowserLogoutFlow: vi.fn<() => Promise<{ logout_url: string }>>(),
  failToConstruct: null as Error | null,
}))

const SECRET = 'synthetic-secret-csrf-9981'

function deferSessions(): Pending[] {
  const pending: Pending[] = []
  sdk.toSession.mockImplementation(
    () => new Promise((resolve, reject) => pending.push({ resolve, reject }))
  )
  return pending
}

function session(id: string, email: string) {
  return { identity: { id, traits: { email } } }
}

function httpError(status: number) {
  return Object.assign(new Error(`status ${status}`), { response: { status } })
}

async function start() {
  const providerModule = await import('../ory')
  const provider = providerModule.createOryProvider()
  const hook = renderHook(provider.useAuthState)
  return { providerModule, provider, ...hook }
}

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  sdk.failToConstruct = null
  vi.stubEnv('VITE_ORY_SDK_URL', 'https://ory.example.test')
  vi.doMock('@ory/client-fetch', () => ({
    Configuration: class {},
    FrontendApi: class {
      constructor() {
        if (sdk.failToConstruct) throw sdk.failToConstruct
      }
      toSession = () => sdk.toSession()
      createBrowserLogoutFlow = () => sdk.createBrowserLogoutFlow()
    },
  }))
})

afterEach(() => {
  vi.doUnmock('@ory/client-fetch')
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('Ory session check ordering', () => {
  it.each([
    ['a late service error', (old: Pending) => old.reject(httpError(500))],
    ['a late signed-out answer', (old: Pending) => old.reject(httpError(401))],
  ])('ignores %s after a newer success', async (_label, finishOld) => {
    const pending = deferSessions()
    const { providerModule, result } = await start()
    await waitFor(() => expect(pending).toHaveLength(1))
    const newer = providerModule.recheckOrySession()
    await waitFor(() => expect(pending).toHaveLength(2))

    await act(async () => {
      pending[1]?.resolve(session('new-user', 'new@example.test'))
      await newer
      finishOld(pending[0] as Pending)
    })

    expect(result.current.user?.id).toBe('new-user')
    expect(result.current.error).toBeNull()
  })

  it('ignores an old success after a newer 401', async () => {
    const pending = deferSessions()
    const { providerModule, result } = await start()
    await waitFor(() => expect(pending).toHaveLength(1))
    const newer = providerModule.recheckOrySession()
    await waitFor(() => expect(pending).toHaveLength(2))

    await act(async () => {
      pending[1]?.reject(httpError(401))
      expect(await newer).toEqual({ status: 'signed-out' })
      pending[0]?.resolve(session('old-user', 'old@example.test'))
    })

    expect(result.current.user).toBeNull()
    expect(result.current.isLoading).toBe(false)
  })

  it('reports superseded and keeps loading until the newer check ends', async () => {
    const pending = deferSessions()
    const { providerModule, result } = await start()
    await waitFor(() => expect(pending).toHaveLength(1))
    const older = providerModule.recheckOrySession()
    await waitFor(() => expect(pending).toHaveLength(2))
    const newer = providerModule.recheckOrySession()
    await waitFor(() => expect(pending).toHaveLength(3))

    await act(async () => {
      pending[1]?.resolve(session('older-user', 'older@example.test'))
      expect(await older).toEqual({ status: 'superseded' })
    })
    expect(result.current.isLoading).toBe(true)
    expect(result.current.user).toBeNull()

    await act(async () => {
      pending[2]?.reject(httpError(403))
      expect(await newer).toMatchObject({ status: 'failed' })
    })
    expect(result.current.error).toMatch(/another verification step/)
  })
})

describe('Ory session contents and diagnostics', () => {
  it.each([
    ['no identity', {}],
    ['no identity id', { identity: { id: '', traits: { email: 'a@example.test' } } }],
    ['no traits', { identity: { id: 'ory-user' } }],
    ['no usable email', { identity: { id: 'ory-user', traits: { email: 'nope' } } }],
  ])('does not authenticate a session with %s', async (_label, value) => {
    sdk.toSession.mockResolvedValue(value)
    const { result } = await start()

    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.user).toBeNull()
    expect(result.current.error).toBe('Ory returned an incomplete session. Sign in again.')
  })

  it('authenticates an email with a dotless domain', async () => {
    sdk.toSession.mockResolvedValue(session('ory-user', 'admin@localhost'))
    const { result } = await start()

    await waitFor(() => expect(result.current.isAuthenticated).toBe(true))
    expect(result.current.user).toEqual({
      id: 'ory-user',
      email: 'admin@localhost',
      name: 'admin',
    })
  })

  it('logs fixed messages that never carry the caught exception', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    sdk.toSession.mockResolvedValue(session('ory-user', 'person@example.test'))
    sdk.createBrowserLogoutFlow.mockRejectedValue(new Error(SECRET))
    const { provider, result } = await start()
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true))

    await act(async () => provider.logout())
    sdk.failToConstruct = new Error(SECRET)
    await act(async () => provider.logout())

    expect(consoleError.mock.calls).toEqual([
      ['Ory logout failed'],
      ['Ory client initialization failed'],
    ])
    expect(result.current.error).toBe('Sign out could not be completed.')
  })
})
