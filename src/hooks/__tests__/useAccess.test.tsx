import { waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createMockProvider, DEFAULT_USER, resetMockAuth } from '@/auth/providers/mock'
import { clearSelectedOrganization, setSelectedOrganization } from '@/lib/organization'
import { mockOrganizations } from '@/mocks/factories'
import { apiUrl } from '@/mocks/handlers/utils'
import { server } from '@/test/setup'
import { createRetainedQueryClient, renderHookWithProviders } from '@/test/utils'
import { documentKeys } from '../useDocuments'
import { membershipKeys } from '../useMemberships'
import { organizationKeys, useDisableOrganization } from '../useOrganizations'
import { useDisableMyAccount, userKeys } from '../useUsers'

const organization = mockOrganizations[0]

describe('access mutations and retained query cache', () => {
  beforeEach(() => {
    resetMockAuth()
    createMockProvider().login()
    clearSelectedOrganization()
  })

  afterEach(() => {
    resetMockAuth()
    clearSelectedOrganization()
  })

  it('removes inactive sensitive resource pages and refreshes organization authority on disable', async () => {
    if (!organization) throw new Error('Seeded organization required')
    setSelectedOrganization(organization.id)
    server.use(
      http.post(
        apiUrl(`/organizations/${organization.id}/disable`),
        () => new HttpResponse(null, { status: 204 })
      )
    )
    const client = createRetainedQueryClient()
    const params = { page: 1, size: 10 }
    const actorId = DEFAULT_USER.id
    const detailKey = organizationKeys.detail(organization.id, actorId, organization.id)
    client.setQueryData(detailKey, { ...organization, enabled: true, caller_role: 'owner' })
    client.setQueryData(organizationKeys.discovery(actorId, organization.id), [organization])
    client.setQueryData(userKeys.list(params, actorId, organization.id), { items: [] })
    client.setQueryData(membershipKeys.list(params), { items: [] })
    client.setQueryData(documentKeys.detail('document-a'), { id: 'document-a' })
    for (const key of [
      detailKey,
      organizationKeys.discovery(actorId, organization.id),
      userKeys.list(params, actorId, organization.id),
      membershipKeys.list(params),
      documentKeys.detail('document-a'),
    ]) {
      expect(client.getQueryCache().find({ queryKey: key })?.getObserversCount()).toBe(0)
      expect(client.getQueryData(key)).toBeDefined()
    }
    const { result, unmount } = renderHookWithProviders(() => useDisableOrganization(), {
      queryClient: client,
    })

    await result.current.mutateAsync(organization.id)

    expect(client.getQueryData(detailKey)).toMatchObject({ enabled: false, users: [] })
    expect(
      client.getQueryState(organizationKeys.discovery(actorId, organization.id))?.isInvalidated
    ).toBe(true)
    expect(client.getQueryData(userKeys.list(params, actorId, organization.id))).toBeUndefined()
    expect(client.getQueryData(membershipKeys.list(params))).toBeUndefined()
    expect(client.getQueryData(documentKeys.detail('document-a'))).toBeUndefined()
    unmount()
    client.clear()
  })

  it('does not submit when selection changes before the organization mutation', async () => {
    if (!organization) throw new Error('Seeded organization required')
    const other = mockOrganizations[1]
    if (!other) throw new Error('Second seeded organization required')
    setSelectedOrganization(other.id)
    let posts = 0
    server.use(
      http.post(apiUrl(`/organizations/${organization.id}/disable`), () => {
        posts += 1
        return new HttpResponse(null, { status: 204 })
      })
    )
    const { result } = renderHookWithProviders(() => useDisableOrganization())

    await expect(result.current.mutateAsync(organization.id)).rejects.toThrow(
      'Select this organization before changing its access.'
    )
    expect(posts).toBe(0)
  })

  it('invalidates authority after refusal without applying a disabled cache state', async () => {
    if (!organization) throw new Error('Seeded organization required')
    setSelectedOrganization(organization.id)
    server.use(
      http.post(apiUrl(`/organizations/${organization.id}/disable`), () =>
        HttpResponse.json({ detail: 'Role changed.' }, { status: 403 })
      )
    )
    const client = createRetainedQueryClient()
    const key = organizationKeys.detail(organization.id, DEFAULT_USER.id, organization.id)
    client.setQueryData(key, { ...organization, enabled: true, caller_role: 'owner' })
    const { result, unmount } = renderHookWithProviders(() => useDisableOrganization(), {
      queryClient: client,
    })

    await expect(result.current.mutateAsync(organization.id)).rejects.toThrow('Role changed.')
    expect(client.getQueryData(key)).toMatchObject({ enabled: true, caller_role: 'owner' })
    await waitFor(() => expect(client.getQueryState(key)?.isInvalidated).toBe(true))
    unmount()
    client.clear()
  })

  it('rejects stale account consent before the request', async () => {
    let posts = 0
    server.use(
      http.post(apiUrl('/users/me/disable'), () => {
        posts += 1
        return new HttpResponse(null, { status: 204 })
      })
    )
    const { result } = renderHookWithProviders(() => useDisableMyAccount())

    await expect(
      result.current.mutateAsync({
        actorId: 'actor-a',
        readActorId: async () => 'actor-a',
        isCurrent: () => false,
        isActorReplaced: () => false,
        onDispatch: () => {},
      })
    ).rejects.toThrow('Your session changed or could not be verified.')
    expect(posts).toBe(0)
  })
})
