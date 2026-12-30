import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useRef, useSyncExternalStore } from 'react'
import {
  ApiError,
  type PaginationParams,
  type User,
  type UserCreate,
  type UserUpdate,
  usersApi,
} from '@/api'
import { useAuth } from '@/auth'
import {
  clearSelectedOrganization,
  getSelectedOrganization,
  subscribeSelectedOrganization,
} from '@/lib/organization'
import { documentKeys } from './useDocuments'
import { membershipKeys } from './useMemberships'
import { organizationKeys } from './useOrganizations'

export const userKeys = {
  all: ['users'] as const,
  lists: () => [...userKeys.all, 'list'] as const,
  list: (params: PaginationParams, actorId?: string | null, selectedId?: string | null) =>
    actorId === undefined && selectedId === undefined
      ? ([...userKeys.lists(), params] as const)
      : actorId === null && selectedId === null
        ? ([...userKeys.lists(), params] as const)
        : ([...userKeys.lists(), actorId ?? null, selectedId ?? null, params] as const),
  details: () => [...userKeys.all, 'detail'] as const,
  detail: (id: string, actorId?: string | null, selectedId?: string | null) =>
    actorId === undefined && selectedId === undefined
      ? ([...userKeys.details(), id] as const)
      : actorId === null && selectedId === null
        ? ([...userKeys.details(), id] as const)
        : ([...userKeys.details(), actorId ?? null, selectedId ?? null, id] as const),
}

function useSelectedOrganizationId(): string | null {
  return useSyncExternalStore(subscribeSelectedOrganization, getSelectedOrganization, () => null)
}

function retryUserRead(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && [401, 403, 404].includes(error.status)) return false
  return failureCount < 2
}

export function useUsers(params: PaginationParams = {}) {
  const { user, isLoading } = useAuth()
  const selectedId = useSelectedOrganizationId()
  const actorId = user?.id ?? null
  return useQuery({
    queryKey: userKeys.list(params, actorId, selectedId),
    queryFn: () => usersApi.list(params),
    enabled: !isLoading,
    retry: retryUserRead,
  })
}

export function useUser(id: string) {
  const { user, isLoading } = useAuth()
  const selectedId = useSelectedOrganizationId()
  const actorId = user?.id ?? null
  return useQuery({
    queryKey: userKeys.detail(id, actorId, selectedId),
    queryFn: () => usersApi.get(id),
    enabled: Boolean(id) && !isLoading,
    retry: retryUserRead,
  })
}

export function useCreateUser() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (data: UserCreate) => usersApi.create(data),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: userKeys.lists() })
    },
  })
}

export function useUpdateUser() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const selectedId = useSelectedOrganizationId()
  const actorId = user?.id ?? null
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: UserUpdate }) => usersApi.update(id, data),
    onMutate: async ({ id, data }) => {
      const key = userKeys.detail(id, actorId, selectedId)
      await queryClient.cancelQueries({ queryKey: key })
      const previousUser = queryClient.getQueryData<User>(key)
      if (previousUser) {
        queryClient.setQueryData<User>(key, {
          ...previousUser,
          ...data,
          name: data.name ?? previousUser.name,
          email: data.email ?? previousUser.email,
        })
      }
      return { previousUser, key }
    },
    onError: (_error, _variables, context) => {
      if (context?.previousUser) queryClient.setQueryData(context.key, context.previousUser)
    },
    onSettled: async (_data, _error, { id }) => {
      await queryClient.invalidateQueries({
        queryKey: userKeys.detail(id, actorId, selectedId),
      })
      await queryClient.invalidateQueries({ queryKey: userKeys.lists() })
    },
  })
}

export function useDeleteUser() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => usersApi.delete(id),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: userKeys.lists() })
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: userKeys.lists() })
    },
    onError: async () => {
      await queryClient.invalidateQueries({ queryKey: userKeys.lists() })
    },
  })
}

export interface DisableAccountConsent {
  actorId: string
  readActorId: () => Promise<string | null>
  isCurrent: () => boolean
  /** Whether a different account is signed in now. */
  isActorReplaced: () => boolean
  /** Called as the request is sent: consent can no longer be withdrawn. */
  onDispatch: () => void
}

export class InvalidatedAccountConsentError extends Error {
  constructor() {
    super(
      'Your session changed or could not be verified. Check which account is signed in and confirm again.'
    )
    this.name = 'InvalidatedAccountConsentError'
  }
}

export interface DisableAccountResult {
  actorChanged: boolean
}

export function useDisableMyAccount() {
  const queryClient = useQueryClient()
  // The confirmation being submitted. One superseded before its request was sent holds nothing.
  const holderRef = useRef<{ consent: DisableAccountConsent; isSent: boolean } | null>(null)

  return useMutation<DisableAccountResult, Error, DisableAccountConsent>({
    retry: false,
    mutationFn: async (consent) => {
      const held = holderRef.current
      if (held && (held.isSent || held.consent.isCurrent())) {
        throw new Error('Account disable is already in progress.')
      }
      const holder = { consent, isSent: false }
      holderRef.current = holder
      try {
        if (!consent.isCurrent()) throw new InvalidatedAccountConsentError()
        let verifiedActorId: string | null
        try {
          verifiedActorId = await consent.readActorId()
        } catch {
          throw new InvalidatedAccountConsentError()
        }
        if (verifiedActorId !== consent.actorId || !consent.isCurrent()) {
          throw new InvalidatedAccountConsentError()
        }

        holder.isSent = true
        consent.onDispatch()
        await usersApi.disableMe()
        if (consent.isActorReplaced()) return { actorChanged: true }

        clearSelectedOrganization()
        await queryClient.cancelQueries()
        for (const key of [
          userKeys.all,
          organizationKeys.all,
          membershipKeys.all,
          documentKeys.all,
        ]) {
          queryClient.removeQueries({ queryKey: key })
        }

        return { actorChanged: false }
      } finally {
        if (holderRef.current === holder) holderRef.current = null
      }
    },
  })
}

export function usePrefetchUser() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const selectedId = useSelectedOrganizationId()
  const actorId = user?.id ?? null
  return useCallback(
    (id: string): void => {
      void queryClient.prefetchQuery({
        queryKey: userKeys.detail(id, actorId, selectedId),
        queryFn: () => usersApi.get(id),
      })
    },
    [actorId, queryClient, selectedId]
  )
}
