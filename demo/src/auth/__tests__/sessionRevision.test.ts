import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createExternalAuthStore } from '../providers/createExternalStore'
import { readSessionRevision } from '../sessionRevision'

const ACTOR = { id: 'actor-a', email: 'a@example.test', name: 'A' }
const OTHER = { id: 'actor-b', email: 'b@example.test', name: 'B' }

/** A page load: fresh module state over the same localStorage. */
async function loadMockSession() {
  vi.resetModules()
  const { createMockProvider } = await import('../providers/mock')
  const provider = createMockProvider()
  const view = renderHook(provider.useAuthState)
  await waitFor(() => expect(view.result.current.isLoading).toBe(false))
  view.unmount()
  return provider
}

describe('session revision', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => localStorage.clear())

  it('does not change when another page load restores the same mock session', async () => {
    const first = await loadMockSession()
    await act(async () => first.login())
    const revision = readSessionRevision()

    await loadMockSession()

    expect(readSessionRevision()).toBe(revision)
  })

  it('changes on a new mock sign-in after the sign-out was observed', async () => {
    const first = await loadMockSession()
    await act(async () => first.login())
    const signedIn = readSessionRevision()
    localStorage.removeItem('mock_auth_user')

    await loadMockSession()
    const signedOut = readSessionRevision()
    expect(signedOut).not.toBe(signedIn)

    const third = await loadMockSession()
    expect(readSessionRevision()).toBe(signedOut)
    await act(async () => third.login())
    expect(readSessionRevision()).not.toBe(signedOut)
  })

  it('advances on an actor change in an SDK store and not on an unchanged update', () => {
    const store = createExternalAuthStore()
    store.setUser(ACTOR)
    const signedIn = readSessionRevision()

    store.setUser({ ...ACTOR, name: 'Renamed' })
    store.setState({ error: null })
    expect(readSessionRevision()).toBe(signedIn)

    store.setUser(OTHER)
    expect(readSessionRevision()).not.toBe(signedIn)
  })

  it('treats a restored SDK session as unchanged, and a settled sign-out as a change', () => {
    createExternalAuthStore().setUser(ACTOR)
    const signedIn = readSessionRevision()

    const reload = createExternalAuthStore()
    reload.setLoading(true)
    reload.setUser(ACTOR)
    expect(readSessionRevision()).toBe(signedIn)

    createExternalAuthStore().setUser(null)
    const signedOut = readSessionRevision()
    expect(signedOut).not.toBe(signedIn)

    createExternalAuthStore().setUser(ACTOR)
    expect(readSessionRevision()).not.toBe(signedOut)
  })

  it('stores no identity', () => {
    createExternalAuthStore().setUser(ACTOR)

    expect(readSessionRevision()).not.toContain(ACTOR.id)
    expect(readSessionRevision()).not.toContain(ACTOR.email)
  })
})
