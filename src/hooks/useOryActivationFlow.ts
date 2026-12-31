import type { SettingsFlow } from '@ory/client-fetch'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'
import {
  bindOryActivationSession,
  isOryRecoverySession,
  type OryActivationBinding,
  type OryActivationOperation,
  type OryActivationProjection,
  parseOryActivationFlow,
  projectOryActivationFlow,
  settingsFlowIdentity,
} from '@/auth/oryActivation'
import { OryActivationNotice, SAVED } from '@/auth/oryActivationMessages'
import { getOryConfig } from '@/auth/oryConfig'
import { createUncachedOryClient } from '@/auth/oryUncachedClient'
import { createOryFrontendApi } from '@/auth/providers/ory'
import { getSelectedOrganization } from '@/lib/organization'

type ActivationData = OryActivationProjection

export class OryAlreadySavedError extends OryActivationNotice {}

interface Ref<T> {
  current: T
}

export interface OryActivationFormHandle {
  current: HTMLFormElement | null
}

interface UseOryActivationFlowInput {
  operation: OryActivationOperation
  flowId: string | null
  enabled: boolean
  formRef: OryActivationFormHandle
  generation: Ref<number>
  binding: Ref<OryActivationBinding | null>
  activeForm: Ref<boolean>
  flowIdentity: Ref<string | null>
  onBindingReady: () => void
  onAlreadySaved: () => void
}

export function useOryActivationFlow(input: UseOryActivationFlowInput) {
  const {
    operation,
    flowId,
    enabled,
    formRef,
    generation,
    binding,
    activeForm,
    flowIdentity,
    onBindingReady,
    onAlreadySaved,
  } = input
  const queryClient = useQueryClient()
  const queryKey = useMemo(
    () => ['ory-activation', operation, flowId ?? 'missing'] as const,
    [operation, flowId]
  )
  const query = useQuery<ActivationData>({
    queryKey,
    enabled,
    queryFn: async () => {
      if (!flowId)
        throw new OryActivationNotice('Use the invitation link from your operator to continue.')
      const client = await createOryFrontendApi()
      const response =
        operation === 'recovery'
          ? await client.getRecoveryFlowRaw({ id: flowId })
          : await client.getSettingsFlowRaw({ id: flowId })
      const flow = parseOryActivationFlow(operation, await response.raw.json())
      if (!activeForm.current) {
        throw new OryActivationNotice(
          'This invitation screen is no longer current. Open the invitation again.'
        )
      }
      // Kratos points a completed settings flow's action at a new flow, so check before projection.
      if (operation === 'settings') {
        flowIdentity.current = settingsFlowIdentity(flow as SettingsFlow)
        if (String(flow.state) === 'success') {
          onAlreadySaved()
          throw new OryAlreadySavedError(SAVED)
        }
      }
      const projected = projectOryActivationFlow(operation, flow, getOryConfig().sdkUrl)
      const requestGeneration = generation.current

      if (operation === 'settings') {
        const session = await (await createUncachedOryClient()).toSession()
        if (requestGeneration !== generation.current || !activeForm.current) {
          throw new OryActivationNotice(
            'This activation screen is no longer current. Open the invitation again.'
          )
        }
        if (!isOryRecoverySession(session, projected.identityId)) {
          throw new OryActivationNotice('Use the operator-issued invitation to set your password.')
        }
        binding.current ??= bindOryActivationSession(
          session,
          projected.identityId,
          getSelectedOrganization(),
          requestGeneration
        )
        if (!binding.current) {
          throw new OryActivationNotice(
            'The recovery session could not be verified. Ask for a new invitation.'
          )
        }
        onBindingReady()
      }

      return projected
    },
    networkMode: 'always',
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
    staleTime: 0,
  })

  const setFlow = useCallback(
    (next: ActivationData): void => {
      if (!formRef.current?.isConnected || !activeForm.current) return
      queryClient.setQueryData(queryKey, next)
    },
    [activeForm, formRef, queryClient, queryKey]
  )
  const removeFlow = useCallback((): void => {
    queryClient.removeQueries({ queryKey, exact: true })
  }, [queryClient, queryKey])

  return {
    data: query.data,
    error: query.error,
    isPending: query.isPending,
    refetch: query.refetch,
    setFlow,
    removeFlow,
    isAlreadySaved: query.error instanceof OryAlreadySavedError,
  }
}
