import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { API_BASE_URL } from '@/api/client'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import { mockOrganizations, mockUsers } from '@/mocks/factories'
import {
  disableActor,
  disableOrganization,
  getLiveMemberships,
  getLiveOrganizations,
  resetAccessState,
} from '@/mocks/handlers/accessState'

const [first, second] = mockOrganizations
const [demo, colleague] = mockUsers
if (!first || !second || !demo || !colleague) throw new Error('Seeded records required')

function request(path: string, selectedId?: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  if (selectedId) headers.set('X-Selected-Org', selectedId)
  return fetch(`${API_BASE_URL}${path}`, { ...init, headers })
}

const post = (path: string, selectedId?: string) => request(path, selectedId, { method: 'POST' })

function setRole(userId: string, role: 'owner' | 'member'): void {
  const membership = getLiveMemberships().find(
    (item) => item.organization_id === first?.id && item.user_id === userId
  )
  if (!membership) throw new Error('Seeded membership required')
  membership.role = role
}

async function discoveredIds(): Promise<string[]> {
  const body = (await (await request('/organizations?page=1&size=100')).json()) as {
    items: Array<{ id: string }>
  }
  return body.items.map((item) => item.id)
}

async function detailRole(): Promise<unknown> {
  const body = (await (await request(`/organizations/${first?.id}`, first?.id)).json()) as {
    caller_role: unknown
  }
  return body.caller_role
}

describe('mock access rules', () => {
  beforeEach(() => {
    resetMockAuth()
    resetAccessState()
    createMockProvider().login()
  })

  afterEach(() => {
    resetMockAuth()
    resetAccessState()
  })

  it('lets an enabled co-owner stand in for self-disable', async () => {
    setRole(colleague.id, 'owner')

    expect((await post('/users/me/disable')).status).toBe(204)
  })

  it('does not count a disabled co-owner', async () => {
    setRole(colleague.id, 'owner')
    disableActor(colleague.id)

    expect((await post('/users/me/disable')).status).toBe(409)
  })

  it.each(['disable', 'enable'])('answers a repeated %s with success', async (action) => {
    const path = `/organizations/${first.id}/${action}`

    expect((await post(path, first.id)).status).toBe(204)
    expect((await post(path, first.id)).status).toBe(204)
  })

  it('forgets disabled organizations, disabled actors and role changes on reset', async () => {
    setRole(demo.id, 'member')
    disableOrganization(first.id, false)
    disableActor(demo.id)

    resetAccessState()

    expect(getLiveOrganizations().find((item) => item.id === first.id)?.enabled).toBe(true)
    expect(await detailRole()).toBe('owner')
  })

  it('reports a changed role on the next read and refuses the former owner', async () => {
    expect(await detailRole()).toBe('owner')

    setRole(demo.id, 'member')

    expect(await detailRole()).toBe('member')
    const refused = await post(`/organizations/${first.id}/disable`, first.id)
    expect(refused.status).toBe(403)
    expect(getLiveOrganizations().find((item) => item.id === first.id)?.enabled).toBe(true)
  })

  it('hides a disabled organization from anyone but its owners', async () => {
    disableOrganization(first.id, false)
    expect(await discoveredIds()).toContain(first.id)

    setRole(demo.id, 'member')

    expect(await discoveredIds()).not.toContain(first.id)
  })

  it('refuses an upload aimed at a disabled organization', async () => {
    disableOrganization(first.id, false)
    const body = new FormData()
    body.set('organization_id', first.id)
    body.set('file', new File(['data'], 'notes.txt', { type: 'text/plain' }))

    const refused = await request('/documents', second.id, { method: 'POST', body })

    expect(refused.status).toBe(403)
    expect(await refused.json()).toEqual({ detail: 'Organization is disabled.' })
  })

  it('refuses creating an organization while the selection is disabled', async () => {
    disableOrganization(first.id, false)

    const refused = await request('/organizations', first.id, {
      method: 'POST',
      body: JSON.stringify({ name: 'New organization' }),
    })

    expect(refused.status).toBe(403)
    expect(getLiveOrganizations()).toHaveLength(mockOrganizations.length)
  })
})
