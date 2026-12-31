import { renderHook, waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanupOry, sessionResponse, stubOryEnv, WHOAMI } from '@/test/ory'
import { server } from '@/test/setup'
import { createOryProvider } from '../ory'

describe('Ory current actor against the real SDK', () => {
  beforeEach(() => {
    localStorage.clear()
    stubOryEnv()
  })

  afterEach(() => {
    cleanupOry()
    localStorage.clear()
  })

  it('asks Kratos past any cache and sees a replaced identity', async () => {
    let identityId = 'ory-user'
    const cacheModes: RequestCache[] = []
    server.use(
      http.get(WHOAMI, async ({ request }) => {
        cacheModes.push(request.cache)
        const session = (await sessionResponse().json()) as { identity: { id: string } }
        session.identity.id = identityId
        return HttpResponse.json(session)
      })
    )
    const provider = createOryProvider()
    const view = renderHook(provider.useAuthState)
    await waitFor(() => expect(view.result.current.user?.id).toBe('ory-user'))
    const readsBefore = cacheModes.length

    await expect(provider.readActorId()).resolves.toBe('ory-user')
    identityId = 'replacement-user'
    await expect(provider.readActorId()).resolves.toBeNull()

    expect(cacheModes.slice(readsBefore)).toEqual(['no-store', 'no-store'])
    view.unmount()
  })
})
