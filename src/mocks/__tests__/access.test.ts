import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { API_BASE_URL } from '@/api/client'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import {
  clearSelectedOrganization,
  getSelectedOrganization,
  setSelectedOrganization,
} from '@/lib/organization'
import { mockOrganizations } from '@/mocks/factories'
import { makeSession, setMockSession } from '@/mocks/handlers/oryState'

const actor = createMockProvider()
const firstOrganization = mockOrganizations[0]
const secondOrganization = mockOrganizations[1]

function api(path: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers)
  const selectedId = getSelectedOrganization()
  if (selectedId && !headers.has('X-Selected-Org')) headers.set('X-Selected-Org', selectedId)
  return fetch(`${API_BASE_URL}${path}`, { ...init, headers })
}

function post(path: string, organizationId?: string): Promise<Response> {
  const headers = new Headers()
  if (organizationId) headers.set('X-Selected-Org', organizationId)
  return api(path, { method: 'POST', headers })
}

async function readJson<T>(response: Response): Promise<T> {
  return (await response.json()) as T
}

describe('organization and account access MSW routes', () => {
  beforeEach(() => {
    resetMockAuth()
    actor.login()
    clearSelectedOrganization()
  })

  afterEach(() => {
    resetMockAuth()
    clearSelectedOrganization()
  })

  it('projects the actor role on paginated discovery and selected detail', async () => {
    if (!firstOrganization || !secondOrganization) throw new Error('Seeded organizations required')

    const response = await api('/organizations?page=1&size=2')
    expect(response.status).toBe(200)
    const discovery = await readJson<{
      items: Array<{ id: string; caller_role?: string | null; users?: unknown[] }>
      total: number
    }>(response)
    expect(discovery.total).toBe(5)
    expect(discovery.items.map(({ id, caller_role }) => [id, caller_role])).toEqual([
      [firstOrganization.id, 'owner'],
      [secondOrganization.id, 'member'],
    ])
    // As the backend does without a selection: the key is there, and no member is.
    expect(discovery.items.map(({ users }) => users)).toEqual([[], []])

    setSelectedOrganization(firstOrganization.id)
    const selected = await readJson<{ items: Array<{ users?: unknown[] }> }>(
      await api('/organizations?page=1&size=1')
    )
    expect(selected.items[0]?.users).toHaveLength(5)
    const detailResponse = await api(`/organizations/${firstOrganization.id}`)
    expect(detailResponse.status).toBe(200)
    const detail = await readJson<{ caller_role?: string | null; users?: unknown[] }>(
      detailResponse
    )
    expect(detail.caller_role).toBe('owner')
    expect(detail.users).toHaveLength(5)
  })

  it('maps an authenticated local Ory session to the demo actor without matching provider IDs', async () => {
    if (!firstOrganization || !secondOrganization) throw new Error('Seeded organizations required')
    resetMockAuth()
    setMockSession(makeSession('ory-demo@example.test', 'session-a', 'unrelated-ory-identity'))

    const response = await api('/organizations?page=1&size=2')
    expect(response.status).toBe(200)
    const discovery = await readJson<{
      items: Array<{ id: string; caller_role?: string | null }>
    }>(response)
    expect(discovery.items.map(({ id, caller_role }) => [id, caller_role])).toEqual([
      [firstOrganization.id, 'owner'],
      [secondOrganization.id, 'member'],
    ])
  })

  it('requires the selected owner and rejects path mismatch or non-owner actions', async () => {
    if (!firstOrganization || !secondOrganization) throw new Error('Seeded organizations required')

    expect((await post(`/organizations/${firstOrganization.id}/disable`)).status).toBe(400)

    setSelectedOrganization(firstOrganization.id)
    expect(
      (await post(`/organizations/${secondOrganization.id}/disable`, firstOrganization.id)).status
    ).toBe(404)

    setSelectedOrganization(secondOrganization.id)
    const refused = await post(
      `/organizations/${secondOrganization.id}/disable`,
      secondOrganization.id
    )
    expect(refused.status).toBe(403)
    expect(await readJson(refused)).toEqual({ detail: 'Insufficient permissions' })
  })

  it('disables and restores an organization while retaining its memberships', async () => {
    if (!firstOrganization) throw new Error('Seeded organizations required')
    setSelectedOrganization(firstOrganization.id)

    const disabledResponse = await post(
      `/organizations/${firstOrganization.id}/disable`,
      firstOrganization.id
    )
    expect(disabledResponse.status).toBe(204)
    expect(await disabledResponse.text()).toBe('')

    const detailResponse = await api(`/organizations/${firstOrganization.id}`)
    expect(detailResponse.status).toBe(200)
    const detail = await readJson<{
      enabled: boolean
      caller_role?: string | null
      users?: unknown[]
    }>(detailResponse)
    expect(detail.enabled).toBe(false)
    expect(detail.caller_role).toBe('owner')
    expect(detail.users).toEqual([])

    const discoveryResponse = await api('/organizations?page=1&size=10')
    const discovery = await readJson<{
      items: Array<{ id: string; enabled: boolean; caller_role?: string | null; users?: unknown[] }>
    }>(discoveryResponse)
    const disabled = discovery.items.find(({ id }) => id === firstOrganization.id)
    expect(disabled).toMatchObject({
      id: firstOrganization.id,
      enabled: false,
      caller_role: 'owner',
    })
    expect(disabled?.users).toEqual([])
    expect((await api('/users?page=1&size=10')).status).toBe(403)

    const enabledResponse = await post(
      `/organizations/${firstOrganization.id}/enable`,
      firstOrganization.id
    )
    expect(enabledResponse.status).toBe(204)
    const restoredResponse = await api(`/organizations/${firstOrganization.id}`)
    const restored = await readJson<{
      enabled: boolean
      caller_role?: string | null
      users?: unknown[]
    }>(restoredResponse)
    expect(restored.enabled).toBe(true)
    expect(restored.caller_role).toBe('owner')
    expect(restored.users).toHaveLength(5)
  })

  it('refuses self-disable for a sole enabled owner, then allows it after disabling the organization', async () => {
    if (!firstOrganization) throw new Error('Seeded organizations required')

    const refused = await post('/users/me/disable')
    expect(refused.status).toBe(409)
    expect(await readJson<{ detail: string }>(refused)).toEqual({
      detail:
        'Cannot disable account while you are the only enabled owner of an enabled organization. Assign another enabled owner or disable that organization first.',
    })

    expect(
      (await post(`/organizations/${firstOrganization.id}/disable`, firstOrganization.id)).status
    ).toBe(204)
    expect((await post('/users/me/disable')).status).toBe(204)
    expect((await api('/organizations?page=1&size=10')).status).toBe(401)
  })
})
