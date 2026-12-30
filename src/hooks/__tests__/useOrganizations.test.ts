import { waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSelectedOrganization, setSelectedOrganization } from '@/lib/organization'
import { mockOrganizations } from '@/mocks/factories'
import { apiUrl } from '@/mocks/handlers/utils'
import { server } from '@/test/setup'
import { createRetainedQueryClient, renderHookWithProviders } from '@/test/utils'
import {
  organizationKeys,
  useCreateOrganization,
  useDeleteOrganization,
  useOrganization,
  useOrganizations,
  usePrefetchOrganization,
  useUpdateOrganization,
} from '../useOrganizations'

describe('useOrganizations', () => {
  beforeEach(() => clearSelectedOrganization())
  describe('useOrganizations hook', () => {
    it('returns paginated organizations with default params', async () => {
      const { result } = renderHookWithProviders(() => useOrganizations())

      await waitFor(() => expect(result.current.isSuccess).toBe(true))

      expect(result.current.data).toBeDefined()
      expect(result.current.data?.items).toHaveLength(5)
      for (const organization of result.current.data?.items ?? []) {
        expect(organization).toHaveProperty('enabled', true)
      }
      expect(result.current.data?.page).toBe(1)
      expect(result.current.data?.size).toBe(10)
      expect(result.current.data?.total).toBe(5)
      expect(result.current.data?.pages).toBe(1)
    })

    it('returns paginated organizations with custom page', async () => {
      const { result } = renderHookWithProviders(() => useOrganizations({ page: 1, size: 3 }))

      await waitFor(() => expect(result.current.isSuccess).toBe(true))

      expect(result.current.data?.page).toBe(1)
      expect(result.current.data?.items).toHaveLength(3)
    })

    it('returns paginated organizations with custom size', async () => {
      const { result } = renderHookWithProviders(() => useOrganizations({ page: 1, size: 2 }))

      await waitFor(() => expect(result.current.isSuccess).toBe(true))

      expect(result.current.data?.size).toBe(2)
      expect(result.current.data?.items).toHaveLength(2)
      expect(result.current.data?.pages).toBe(3)
    })

    it('returns partial page for last page', async () => {
      const { result } = renderHookWithProviders(() => useOrganizations({ page: 3, size: 2 }))

      await waitFor(() => expect(result.current.isSuccess).toBe(true))

      expect(result.current.data?.page).toBe(3)
      expect(result.current.data?.items).toHaveLength(1) // 5 total, page 3 with size 2 has 1 item
    })

    it('starts in loading state', () => {
      const { result } = renderHookWithProviders(() => useOrganizations())

      expect(result.current.isLoading).toBe(true)
      expect(result.current.data).toBeUndefined()
    })

    it('uses correct query key', async () => {
      const params = { page: 1, size: 10 }
      const { result, queryClient } = renderHookWithProviders(() => useOrganizations(params))

      await waitFor(() => expect(result.current.isSuccess).toBe(true))

      const queryState = queryClient.getQueryState(organizationKeys.list(params, null, null))
      expect(queryState).toBeDefined()
      expect(queryState?.status).toBe('success')
    })
  })

  describe('useOrganization hook', () => {
    it('returns single organization by id', async () => {
      // First get an organization ID from the list
      const listResult = renderHookWithProviders(() => useOrganizations())
      await waitFor(() => expect(listResult.result.current.isSuccess).toBe(true))

      const orgId = listResult.result.current.data?.items[0]?.id
      expect(orgId).toBeDefined()
      if (orgId) setSelectedOrganization(orgId)

      const { result } = renderHookWithProviders(() => useOrganization(orgId ?? ''))

      await waitFor(() => expect(result.current.isSuccess).toBe(true))

      expect(result.current.data).toBeDefined()
      expect(result.current.data?.id).toBe(orgId)
      expect(result.current.data?.name).toBeDefined()
      expect(result.current.data).toHaveProperty('enabled', true)
    })

    it('returns 404 for non-existent organization', async () => {
      const missingId = '00000000-0000-4000-8000-000000000099'
      setSelectedOrganization(missingId)
      const { result } = renderHookWithProviders(() => useOrganization(missingId))

      await waitFor(() => expect(result.current.isError).toBe(true))

      expect(result.current.error).toBeDefined()
    })

    it('does not fetch when id is empty', () => {
      const { result } = renderHookWithProviders(() => useOrganization(''))

      // Query should not be enabled
      expect(result.current.fetchStatus).toBe('idle')
    })
  })

  describe('useCreateOrganization hook', () => {
    it('creates an organization and invalidates organization lists', async () => {
      const { result, queryClient } = renderHookWithProviders(() => useCreateOrganization())
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

      result.current.mutate({ name: 'New organization' })

      await waitFor(() => expect(result.current.isSuccess).toBe(true))

      expect(result.current.data?.name).toBe('New organization')
      expect(result.current.data).toHaveProperty('enabled', true)
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: organizationKeys.lists() })
    })
  })

  describe('useUpdateOrganization hook', () => {
    it('keeps the current name when an update omits it', async () => {
      const organization = mockOrganizations[0]
      if (!organization) throw new Error('Seeded organizations are required')
      setSelectedOrganization(organization.id)
      let release: () => void = () => {}
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      server.use(
        http.patch(apiUrl(`/organizations/${organization.id}`), async () => {
          await held
          return HttpResponse.json(organization)
        })
      )

      const queryClient = createRetainedQueryClient()
      const { result } = renderHookWithProviders(() => useUpdateOrganization(), { queryClient })
      // No one is signed in here, so the hook's key carries a null actor.
      const key = organizationKeys.detail(organization.id, null, organization.id)
      queryClient.setQueryData(key, { ...organization, name: 'Cached name' })
      const write = vi.spyOn(queryClient, 'setQueryData')

      result.current.mutate({ id: organization.id, data: {} })

      // The optimistic write, before the server has answered.
      await waitFor(() =>
        expect(write).toHaveBeenCalledWith(key, expect.objectContaining({ name: 'Cached name' }))
      )
      release()
      await waitFor(() => expect(result.current.isSuccess).toBe(true))
      expect(result.current.data?.name).toBe(organization.name)
    })

    it('preserves a false enabled flag when updating the name', async () => {
      const organization = mockOrganizations[0]
      if (!organization) throw new Error('Seeded organizations are required')

      let response = {
        ...organization,
        enabled: false,
        caller_role: 'owner' as const,
      }
      server.use(
        http.get(apiUrl(`/organizations/${organization.id}`), () => HttpResponse.json(response)),
        http.patch(apiUrl(`/organizations/${organization.id}`), async ({ request }) => {
          const body = (await request.json()) as { name?: string }
          response = { ...response, name: body.name ?? response.name }
          return HttpResponse.json(response)
        })
      )

      const queryClient = createRetainedQueryClient()
      const { result } = renderHookWithProviders(() => useUpdateOrganization(), { queryClient })
      queryClient.setQueryData(organizationKeys.detail(organization.id), response)

      result.current.mutate({ id: organization.id, data: { name: 'Updated organization' } })

      await waitFor(() => expect(result.current.isSuccess).toBe(true))

      expect(result.current.data?.id).toBe(organization.id)
      expect(result.current.data?.name).toBe('Updated organization')
      expect(result.current.data).toHaveProperty('enabled', false)
      expect(result.current.data).toHaveProperty('caller_role', 'owner')
    })

    it('rolls back an optimistic update after a missing organization response', async () => {
      const source = mockOrganizations[0]
      if (!source) throw new Error('Seeded organizations are required')
      const original = { ...source, id: 'missing-organization' }
      const queryClient = createRetainedQueryClient()
      const { result } = renderHookWithProviders(() => useUpdateOrganization(), { queryClient })
      queryClient.setQueryData(organizationKeys.detail(original.id), original)

      result.current.mutate({ id: original.id, data: { name: 'Temporary name' } })

      await waitFor(() => expect(result.current.isError).toBe(true))

      expect(queryClient.getQueryData(organizationKeys.detail(original.id))).toEqual(original)
    })

    it('reports a missing update without cached organization detail', async () => {
      const queryClient = createRetainedQueryClient()
      const { result } = renderHookWithProviders(() => useUpdateOrganization(), { queryClient })

      result.current.mutate({ id: 'missing-organization', data: { name: 'Temporary name' } })

      await waitFor(() => expect(result.current.isError).toBe(true))
      expect(
        queryClient.getQueryData(organizationKeys.detail('missing-organization'))
      ).toBeUndefined()
    })
  })

  describe('useDeleteOrganization hook', () => {
    it('successfully deletes organization detail when no cache exists', async () => {
      const organization = mockOrganizations[0]
      if (!organization) throw new Error('Seeded organizations are required')

      const queryClient = createRetainedQueryClient()
      const { result } = renderHookWithProviders(() => useDeleteOrganization(), { queryClient })

      result.current.mutate(organization.id)

      await waitFor(() => expect(result.current.isSuccess).toBe(true))

      expect(queryClient.getQueryData(organizationKeys.detail(organization.id))).toBeUndefined()
    })

    it('restores cached organization detail after a missing delete response', async () => {
      const source = mockOrganizations[0]
      if (!source) throw new Error('Seeded organizations are required')
      const original = { ...source, id: 'missing-organization' }
      const queryClient = createRetainedQueryClient()
      const { result } = renderHookWithProviders(() => useDeleteOrganization(), { queryClient })
      queryClient.setQueryData(organizationKeys.detail(original.id), original)

      result.current.mutate(original.id)

      await waitFor(() => expect(result.current.isError).toBe(true))

      expect(queryClient.getQueryData(organizationKeys.detail(original.id))).toEqual(original)
    })

    it('reports a missing delete without cached organization detail', async () => {
      const queryClient = createRetainedQueryClient()
      const { result } = renderHookWithProviders(() => useDeleteOrganization(), { queryClient })

      result.current.mutate('missing-organization')

      await waitFor(() => expect(result.current.isError).toBe(true))
      expect(
        queryClient.getQueryData(organizationKeys.detail('missing-organization'))
      ).toBeUndefined()
    })
  })

  describe('usePrefetchOrganization hook', () => {
    it('prefetches and caches organization details', async () => {
      const organization = mockOrganizations[0]
      if (!organization) throw new Error('Seeded organizations are required')
      setSelectedOrganization(organization.id)

      const queryClient = createRetainedQueryClient()
      const { result } = renderHookWithProviders(() => usePrefetchOrganization(), { queryClient })

      result.current(organization.id)

      await waitFor(() =>
        expect(
          queryClient.getQueryState(organizationKeys.detail(organization.id, null, organization.id))
            ?.status
        ).toBe('success')
      )
      expect(
        queryClient.getQueryData(organizationKeys.detail(organization.id, null, organization.id))
      ).toMatchObject({ id: organization.id, name: organization.name })
    })
  })

  describe('organizationKeys', () => {
    it('generates correct query keys', () => {
      expect(organizationKeys.all).toEqual(['organizations'])
      expect(organizationKeys.lists()).toEqual(['organizations', 'list'])
      expect(organizationKeys.list({ page: 1, size: 10 })).toEqual([
        'organizations',
        'list',
        null,
        null,
        { page: 1, size: 10 },
      ])
      expect(organizationKeys.details()).toEqual(['organizations', 'detail'])
      expect(organizationKeys.detail('123')).toEqual(['organizations', 'detail', null, null, '123'])
    })
  })
})
