import { waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createMockProvider, DEFAULT_USER, resetMockAuth } from '@/auth/providers/mock'
import {
  clearSelectedOrganization,
  getSelectedOrganization,
  setSelectedOrganization,
} from '@/lib/organization'
import { mockOrganizations } from '@/mocks/factories'
import { apiUrl } from '@/mocks/handlers/utils'
import { server } from '@/test/setup'
import { createRetainedQueryClient, renderHookWithProviders } from '@/test/utils'
import { documentKeys } from '../useDocuments'
import { membershipKeys } from '../useMemberships'
import {
  organizationKeys,
  useDisableOrganization,
  useEnableOrganization,
} from '../useOrganizations'
import { type DisableAccountConsent, useDisableMyAccount, userKeys } from '../useUsers'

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
    client.setQueryData(organizationKeys.list(params, actorId, organization.id), { items: [] })
    client.setQueryData(userKeys.list(params, actorId, organization.id), { items: [] })
    client.setQueryData(membershipKeys.list(params), { items: [] })
    client.setQueryData(documentKeys.detail('document-a'), { id: 'document-a' })
    for (const key of [
      detailKey,
      organizationKeys.discovery(actorId, organization.id),
      organizationKeys.list(params, actorId, organization.id),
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
    expect(
      client.getQueryState(organizationKeys.list(params, actorId, organization.id))?.isInvalidated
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

  function seedScopedData(client: ReturnType<typeof createRetainedQueryClient>) {
    client.setQueryData(userKeys.all, ['cached'])
    client.setQueryData(documentKeys.all, ['cached'])
    client.setQueryData(membershipKeys.all, ['cached'])
    client.setQueryData(organizationKeys.all, ['cached'])
  }

  const consent = (overrides: Partial<DisableAccountConsent> = {}): DisableAccountConsent => ({
    actorId: DEFAULT_USER.id,
    readActorId: async () => DEFAULT_USER.id,
    isCurrent: () => true,
    isActorReplaced: () => false,
    onDispatch: () => {},
    ...overrides,
  })

  function acceptSelfDisable() {
    server.use(
      http.post(apiUrl('/users/me/disable'), () => new HttpResponse(null, { status: 204 }))
    )
  }

  it('clears the selection and every scoped cache after self-disable', async () => {
    if (!organization) throw new Error('Seeded organization required')
    setSelectedOrganization(organization.id)
    acceptSelfDisable()
    const client = createRetainedQueryClient()
    seedScopedData(client)
    const { result, unmount } = renderHookWithProviders(() => useDisableMyAccount(), {
      queryClient: client,
    })

    await expect(result.current.mutateAsync(consent())).resolves.toEqual({ actorChanged: false })

    expect(getSelectedOrganization()).toBeNull()
    for (const key of [userKeys.all, documentKeys.all, membershipKeys.all, organizationKeys.all]) {
      expect(client.getQueryData(key)).toBeUndefined()
    }
    unmount()
    client.clear()
  })

  it("leaves a replacement actor's selection and cache when the actor changes mid-request", async () => {
    if (!organization) throw new Error('Seeded organization required')
    setSelectedOrganization(organization.id)
    acceptSelfDisable()
    const client = createRetainedQueryClient()
    seedScopedData(client)
    let replaced = false
    const { result, unmount } = renderHookWithProviders(() => useDisableMyAccount(), {
      queryClient: client,
    })

    const outcome = result.current.mutateAsync(
      consent({
        onDispatch: () => {
          replaced = true
        },
        isActorReplaced: () => replaced,
      })
    )

    await expect(outcome).resolves.toEqual({ actorChanged: true })
    expect(getSelectedOrganization()).toBe(organization.id)
    expect(client.getQueryData(userKeys.all)).toEqual(['cached'])
    unmount()
    client.clear()
  })

  it('cancels a read that started before the disable so it cannot restore the old state', async () => {
    if (!organization) throw new Error('Seeded organization required')
    setSelectedOrganization(organization.id)
    server.use(
      http.post(
        apiUrl(`/organizations/${organization.id}/disable`),
        () => new HttpResponse(null, { status: 204 })
      )
    )
    const client = createRetainedQueryClient()
    const key = organizationKeys.detail(organization.id, DEFAULT_USER.id, organization.id)
    client.setQueryData(key, { ...organization, enabled: true })
    let answer: (value: unknown) => void = () => {}
    const stale = client
      .fetchQuery({
        queryKey: key,
        queryFn: () =>
          new Promise((resolve) => {
            answer = resolve
          }),
        staleTime: 0,
      })
      .catch(() => 'cancelled')
    const { result, unmount } = renderHookWithProviders(() => useDisableOrganization(), {
      queryClient: client,
    })

    await result.current.mutateAsync(organization.id)
    answer({ ...organization, enabled: true })
    await stale

    expect(client.getQueryData(key)).toMatchObject({ enabled: false })
    unmount()
    client.clear()
  })

  it('marks the organization enabled and drops its empty member list on re-enable', async () => {
    if (!organization) throw new Error('Seeded organization required')
    setSelectedOrganization(organization.id)
    server.use(
      http.post(
        apiUrl(`/organizations/${organization.id}/enable`),
        () => new HttpResponse(null, { status: 204 })
      )
    )
    const client = createRetainedQueryClient()
    const key = organizationKeys.detail(organization.id, DEFAULT_USER.id, organization.id)
    client.setQueryData(key, { ...organization, enabled: false, users: [] })
    const { result, unmount } = renderHookWithProviders(() => useEnableOrganization(), {
      queryClient: client,
    })

    await result.current.mutateAsync(organization.id)

    expect(client.getQueryData(key)).toMatchObject({ enabled: true })
    expect(client.getQueryData(key)).not.toHaveProperty('users')
    unmount()
    client.clear()
  })
})
