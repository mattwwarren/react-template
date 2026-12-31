import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useSyncExternalStore } from 'react'
import {
  ApiError,
  type Organization,
  type OrganizationCreate,
  type OrganizationUpdate,
  organizationsApi,
  type PaginationParams,
} from '@/api'
import { useAuth } from '@/auth'
import {
  clearSelectedOrganization,
  getSelectedOrganization,
  subscribeSelectedOrganization,
} from '@/lib/organization'
import { documentKeys } from './useDocuments'
import { membershipKeys } from './useMemberships'

const DISCOVERY_PAGE_SIZE = 100

export const organizationKeys = {
  all: ['organizations'] as const,
  lists: () => [...organizationKeys.all, 'list'] as const,
  list: (
    params: PaginationParams,
    actorId: string | null = null,
    selectedId: string | null = null
  ) => [...organizationKeys.lists(), actorId, selectedId, params] as const,
  details: () => [...organizationKeys.all, 'detail'] as const,
  detail: (id: string, actorId: string | null = null, selectedId: string | null = null) =>
    [...organizationKeys.details(), actorId, selectedId, id] as const,
  discoveries: () => [...organizationKeys.all, 'discovery'] as const,
  discovery: (actorId: string | null = null, selectedId: string | null = null) =>
    [...organizationKeys.discoveries(), actorId, selectedId] as const,
}

function useSelectedOrganizationId(): string | null {
  return useSyncExternalStore(subscribeSelectedOrganization, getSelectedOrganization, () => null)
}

/** A read the API answered by denying it, as opposed to one that failed and may work again. */
export function isAccessDenial(error: unknown): boolean {
  return error instanceof ApiError && [401, 403, 404].includes(error.status)
}

function retryAccessRead(failureCount: number, error: unknown): boolean {
  if (isAccessDenial(error)) return false
  return failureCount < 2
}

export function useOrganizations(params: PaginationParams = {}) {
  const { user, isLoading } = useAuth()
  const selectedId = useSelectedOrganizationId()
  const actorId = user?.id ?? null
  return useQuery({
    queryKey: organizationKeys.list(params, actorId, selectedId),
    queryFn: () => organizationsApi.list(params),
    enabled: !isLoading,
    retry: retryAccessRead,
  })
}

async function fetchOrganizationDiscovery(): Promise<Organization[]> {
  const firstPage = await organizationsApi.list({ page: 1, size: DISCOVERY_PAGE_SIZE })
  const organizations = [...firstPage.items]
  for (let page = 2; page <= firstPage.pages; page += 1) {
    const nextPage = await organizationsApi.list({ page, size: DISCOVERY_PAGE_SIZE })
    organizations.push(...nextPage.items)
  }
  return organizations
}

export function useOrganizationDiscovery() {
  const { user, isLoading } = useAuth()
  const selectedId = useSelectedOrganizationId()
  const actorId = user?.id ?? null
  return useQuery({
    queryKey: organizationKeys.discovery(actorId, selectedId),
    queryFn: fetchOrganizationDiscovery,
    enabled: !isLoading,
    staleTime: 5 * 60 * 1000,
    retry: retryAccessRead,
  })
}

/** True while the selected organization is known to be disabled, when the API refuses changes. */
export function useIsSelectionDisabled(): boolean {
  const selectedId = useSelectedOrganizationId()
  const { data } = useOrganizationDiscovery()
  return data?.some((item) => item.id === selectedId && !item.enabled) === true
}

export function useOrganization(id: string) {
  const { user, isLoading } = useAuth()
  const selectedId = useSelectedOrganizationId()
  const actorId = user?.id ?? null
  return useQuery({
    queryKey: organizationKeys.detail(id, actorId, selectedId),
    queryFn: () => organizationsApi.get(id),
    enabled: Boolean(id) && !isLoading && selectedId === id,
    // Carries caller_role, which gates owner actions: never serve it from cache alone.
    staleTime: 0,
    refetchOnMount: 'always',
    retry: retryAccessRead,
  })
}

export function useCreateOrganization() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (data: OrganizationCreate) => organizationsApi.create(data),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: organizationKeys.lists() })
      await queryClient.invalidateQueries({ queryKey: organizationKeys.discoveries() })
    },
  })
}

export function useUpdateOrganization() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const selectedId = useSelectedOrganizationId()
  const actorId = user?.id ?? null

  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: OrganizationUpdate }) =>
      organizationsApi.update(id, data),
    onMutate: async ({ id, data }) => {
      const key = organizationKeys.detail(id, actorId, selectedId)
      await queryClient.cancelQueries({ queryKey: key })
      const previousOrg = queryClient.getQueryData<Organization>(key)
      if (previousOrg) {
        queryClient.setQueryData<Organization>(key, {
          ...previousOrg,
          ...data,
          name: data.name ?? previousOrg.name,
        })
      }
      return { previousOrg, key }
    },
    onError: (_error, _variables, context) => {
      if (context?.previousOrg) queryClient.setQueryData(context.key, context.previousOrg)
    },
    onSettled: async (_data, _error, { id }) => {
      await queryClient.invalidateQueries({
        queryKey: organizationKeys.detail(id, actorId, selectedId),
      })
      await queryClient.invalidateQueries({ queryKey: organizationKeys.lists() })
      await queryClient.invalidateQueries({ queryKey: organizationKeys.discoveries() })
    },
  })
}

function useOrganizationAccessMutation(action: 'disable' | 'enable') {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const selectedId = useSelectedOrganizationId()
  const actorId = user?.id ?? null

  return useMutation({
    mutationFn: async (id: string) => {
      if (getSelectedOrganization() !== id) {
        throw new Error('Select this organization before changing its access.')
      }
      return action === 'disable' ? organizationsApi.disable(id) : organizationsApi.enable(id)
    },
    onSuccess: async (_data, id) => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: organizationKeys.all }),
        queryClient.cancelQueries({ queryKey: ['users'] }),
        queryClient.cancelQueries({ queryKey: membershipKeys.all }),
        queryClient.cancelQueries({ queryKey: documentKeys.all }),
      ])

      queryClient.removeQueries({ queryKey: ['users'] })
      queryClient.removeQueries({ queryKey: membershipKeys.all })
      queryClient.removeQueries({ queryKey: documentKeys.all })

      const key = organizationKeys.detail(id, actorId, selectedId)
      queryClient.setQueryData<Organization>(key, (current) => {
        if (!current) return current
        if (action === 'disable') return { ...current, enabled: false, users: [] }
        const { users: _users, ...metadata } = current
        return { ...metadata, enabled: true }
      })
      await queryClient.invalidateQueries({ queryKey: organizationKeys.all })
    },
    onError: async () => {
      await queryClient.invalidateQueries({ queryKey: organizationKeys.all })
    },
  })
}

export function useDisableOrganization() {
  return useOrganizationAccessMutation('disable')
}

export function useEnableOrganization() {
  return useOrganizationAccessMutation('enable')
}

export function useDeleteOrganization() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const selectedId = useSelectedOrganizationId()
  const actorId = user?.id ?? null

  return useMutation({
    mutationFn: (id: string) => organizationsApi.delete(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: organizationKeys.lists() })
      const key = organizationKeys.detail(id, actorId, selectedId)
      await queryClient.cancelQueries({ queryKey: key })
      const previousOrg = queryClient.getQueryData<Organization>(key)
      queryClient.removeQueries({ queryKey: key })
      return { previousOrg, key }
    },
    onSuccess: (_data, id) => {
      if (getSelectedOrganization() === id) clearSelectedOrganization()
    },
    onError: (_error, _id, context) => {
      if (context?.previousOrg) queryClient.setQueryData(context.key, context.previousOrg)
      void queryClient.invalidateQueries({ queryKey: organizationKeys.lists() })
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: organizationKeys.lists() })
      await queryClient.invalidateQueries({ queryKey: organizationKeys.discoveries() })
    },
  })
}

export function usePrefetchOrganization() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const selectedId = useSelectedOrganizationId()
  const actorId = user?.id ?? null

  return useCallback(
    (id: string): void => {
      if (!id || id !== selectedId) return
      void queryClient.prefetchQuery({
        queryKey: organizationKeys.detail(id, actorId, selectedId),
        queryFn: () => organizationsApi.get(id),
      })
    },
    [actorId, queryClient, selectedId]
  )
}
