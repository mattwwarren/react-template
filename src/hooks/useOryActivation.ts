import type { RecoveryFlow, SettingsFlow } from '@ory/client-fetch'
import { onlineManager, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  activationFormFields,
  activationSafeMessage,
  bindOryActivationSession,
  buildOryPasswordBody,
  compareOryActivationSession,
  createUncachedOryClient,
  isOryRecoverySession,
  type OryActivationBinding,
  type OryActivationOperation,
  type OryActivationProjection,
  parseOryActivationFlow,
  projectOryActivationFlow,
} from '@/auth/oryActivation'
import { getOryConfig } from '@/auth/oryConfig'
import { createOryFrontendApi } from '@/auth/providers/ory'
import { oryResponseBody, oryResponseStatus, submitOryRecovery } from '@/hooks/useOryFlow'
import { getSelectedOrganization, subscribeSelectedOrganization } from '@/lib/organization'

interface FormHandle {
  current: HTMLFormElement | null
}

type ActivationData = OryActivationProjection
type ActivationPhase = 'form' | 'cleanup' | 'complete' | 'session-changed'

class ActivationError extends Error {}

export type OryActivationCleanupResult =
  | { status: 'complete' }
  | { status: 'session-changed' }
  | { status: 'superseded' }
  | { status: 'failed'; message: string }

export function useOryActivation(
  operation: OryActivationOperation,
  flowId: string | null,
  formRef: FormHandle,
  navigate: (path: string) => void,
  navigateToSettings: (flowId: string) => Promise<void>,
  reconcileRecovery: (
    flowId: string
  ) => Promise<{ kind: 'settings'; flowId: string } | { kind: 'flow'; flow: RecoveryFlow }>,
  runCleanup: (
    binding: OryActivationBinding,
    isCurrent: () => boolean
  ) => Promise<OryActivationCleanupResult>
) {
  const queryClient = useQueryClient()
  const generation = useRef(0)
  const binding = useRef<OryActivationBinding | null>(null)
  const inFlight = useRef(false)
  const activeForm = useRef(false)
  const cleanupRef = useRef<() => Promise<void>>(async () => undefined)
  const [phase, setPhase] = useState<ActivationPhase>('form')
  const [bindingReady, setBindingReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [deadForm, setDeadForm] = useState<string | null>(null)
  const queryKey = ['ory-activation', operation, flowId ?? 'missing'] as const
  const clientQuery = useQuery<ActivationData>({
    queryKey,
    enabled: flowId !== null,
    queryFn: async () => {
      if (!flowId)
        throw new ActivationError('Use the invitation link from your operator to continue.')
      const client = await createOryFrontendApi()
      const response =
        operation === 'recovery'
          ? await client.getRecoveryFlowRaw({ id: flowId })
          : await client.getSettingsFlowRaw({ id: flowId })
      const flow = parseOryActivationFlow(operation, await response.raw.json())
      if (!activeForm.current)
        throw new ActivationError(
          'This invitation screen is no longer current. Open the invitation again.'
        )
      // Kratos points a completed settings flow's action at a new flow, so check before projecting.
      if (operation === 'settings' && String(flow.state) === 'success') {
        throw new ActivationError(
          'This activation was interrupted. Ask the operator for a new invitation.'
        )
      }
      const projected = projectOryActivationFlow(operation, flow, getOryConfig().sdkUrl)
      const requestGeneration = generation.current

      if (operation === 'settings') {
        const session = await (await createUncachedOryClient()).toSession()
        if (requestGeneration !== generation.current || !activeForm.current) {
          throw new ActivationError(
            'This activation screen is no longer current. Open the invitation again.'
          )
        }
        if (!isOryRecoverySession(session, projected.identityId)) {
          throw new ActivationError('Use the operator-issued invitation to set your password.')
        }
        binding.current ??= bindOryActivationSession(
          session,
          projected.identityId,
          getSelectedOrganization(),
          requestGeneration
        )
        if (!binding.current)
          throw new ActivationError(
            'The recovery session could not be verified. Ask for a new invitation.'
          )
        setBindingReady(true)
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
  useEffect(() => {
    generation.current += 1
    activeForm.current = true
    return () => {
      activeForm.current = false
      generation.current += 1
      binding.current = null
    }
  }, [])
  useEffect(() => {
    if (!bindingReady) return
    const original = binding.current
    if (!original) return
    return subscribeSelectedOrganization(() => {
      if (getSelectedOrganization() !== original.organizationId) original.selectionValid = false
    })
  }, [bindingReady])
  const data = clientQuery.data
  const setSafeFlow = useCallback(
    (next: ActivationData): void => {
      if (!formRef.current?.isConnected || !activeForm.current) return
      queryClient.setQueryData(queryKey, next)
    },
    [formRef, queryClient, queryKey]
  )
  const markSessionChanged = useCallback((): void => {
    generation.current += 1
    binding.current = null
    setBindingReady(false)
    setPhase('session-changed')
    setError(
      'Your sign-in changed during activation. We left the current session and organization selection intact. Open a new invitation or contact the operator.'
    )
    formRef.current?.reset()
    queryClient.removeQueries({ queryKey, exact: true })
  }, [formRef, queryClient, queryKey])
  const installFlow = useCallback(
    (nextOperation: OryActivationOperation, flow: RecoveryFlow | SettingsFlow): ActivationData =>
      projectOryActivationFlow(nextOperation, flow, getOryConfig().sdkUrl),
    []
  )
  const submit = useCallback(async (): Promise<void> => {
    if (inFlight.current || !data || !formRef.current?.isConnected) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    const requestGeneration = generation.current
    const fields = activationFormFields(formRef.current)
    try {
      if (!onlineManager.isOnline()) {
        setError('Your device is offline. Reconnect and try again. Nothing was sent.')
        return
      }
      if (data.expiresAt <= Date.now()) {
        setError(activationSafeMessage(410))
        return
      }
      const client = await createOryFrontendApi()
      if (operation === 'recovery') {
        const result = await submitOryRecovery(client, {
          flowId: data.id,
          csrfToken: data.csrfToken,
          fields,
          isCurrent: () =>
            requestGeneration === generation.current && Boolean(formRef.current?.isConnected),
          reconcile: reconcileRecovery,
        })
        if (result.kind === 'superseded') return
        if (result.kind === 'settings') {
          await navigateToSettings(result.flowId)
        } else if (result.kind === 'flow') {
          setSafeFlow(installFlow('recovery', result.flow))
          formRef.current.reset()
          if (result.message) setError(result.message)
        } else {
          setError(result.message)
        }
        return
      }

      const original = binding.current
      if (!original || original.generation !== requestGeneration) {
        markSessionChanged()
        return
      }
      const current = await (await createUncachedOryClient()).toSession()
      if (compareOryActivationSession(original, current) !== 'match') {
        markSessionChanged()
        return
      }
      const body = buildOryPasswordBody(fields, data.csrfToken)
      try {
        const response = await client.updateSettingsFlowRaw({
          flow: data.id,
          updateSettingsFlowBody: body,
        })
        const updated = parseOryActivationFlow(
          'settings',
          await response.raw.json()
        ) as SettingsFlow
        if (requestGeneration !== generation.current || !formRef.current?.isConnected) return
        if (updated.state === 'success') {
          formRef.current.reset()
          setPhase('cleanup')
          setError('Password set. Ending the temporary invitation session before sign-in.')
          inFlight.current = false
          await cleanupRef.current()
          return
        }
        setSafeFlow(installFlow('settings', updated))
        formRef.current.reset()
      } catch (failure) {
        const status = oryResponseStatus(failure)
        if (status === 400) {
          try {
            const rejected = parseOryActivationFlow(
              'settings',
              await oryResponseBody(failure)
            ) as SettingsFlow
            setSafeFlow(installFlow('settings', rejected))
            formRef.current.reset()
            return
          } catch {
            // An unusable body cannot be rendered as Kratos validation feedback.
          }
        }
        const fresh = await (await createUncachedOryClient())
          .toSession()
          .catch((error: unknown) => {
            if (oryResponseStatus(error) === 401) return null
            throw error
          })
        if (fresh && compareOryActivationSession(original, fresh) !== 'match') {
          markSessionChanged()
          return
        }
        // Kratos refuses every further write to this form: a rotated CSRF cookie, an
        // unprivileged or ended session, or an expired flow. Re-reading it cannot recover.
        if (status === 401 || status === 403 || status === 410) {
          formRef.current.reset()
          setDeadForm(
            'Your password was not changed and this form can no longer be used. Ask the operator for a new invitation.'
          )
          return
        }
        try {
          const refreshed = await client.getSettingsFlowRaw({ id: data.id })
          const latest = parseOryActivationFlow(
            'settings',
            await refreshed.raw.json()
          ) as SettingsFlow
          if (latest.state === 'success') {
            formRef.current.reset()
            setPhase('cleanup')
            setError('Password set. Ending the temporary invitation session before sign-in.')
            inFlight.current = false
            await cleanupRef.current()
            return
          }
          setSafeFlow(installFlow('settings', latest))
          formRef.current.reset()
        } catch {
          formRef.current.reset()
        }
        setError(
          'We could not confirm whether the password changed. Review the current form and submit a new value only when ready.'
        )
      }
    } catch (failure) {
      setError(
        failure instanceof ActivationError
          ? failure.message
          : activationSafeMessage(oryResponseStatus(failure))
      )
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }, [
    data,
    formRef,
    installFlow,
    markSessionChanged,
    navigateToSettings,
    operation,
    reconcileRecovery,
    setSafeFlow,
  ])
  const cleanup = useCallback(async (): Promise<void> => {
    const original = binding.current
    if (inFlight.current || !original || original.generation !== generation.current) {
      if (!original) markSessionChanged()
      return
    }
    inFlight.current = true
    setBusy(true)
    setError(null)
    const requestGeneration = generation.current
    try {
      const result = await runCleanup(original, () => requestGeneration === generation.current)
      if (result.status === 'superseded') return
      if (result.status === 'session-changed') {
        markSessionChanged()
        return
      }
      if (result.status === 'failed') throw new ActivationError(result.message)
      binding.current = null
      setBindingReady(false)
      setPhase('complete')
      setError(null)
      navigate('/login')
    } catch (failure) {
      if (requestGeneration !== generation.current || phase === 'session-changed') return
      setError(
        failure instanceof ActivationError
          ? failure.message
          : 'Sign-out could not be verified. Retry cleanup to continue.'
      )
      setPhase('cleanup')
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }, [markSessionChanged, navigate, phase, runCleanup])
  cleanupRef.current = cleanup
  const retryCleanup = cleanup
  const restart = useCallback((): void => {
    generation.current += 1
    binding.current = null
    setBindingReady(false)
    setPhase('form')
    setError(null)
    queryClient.removeQueries({ queryKey, exact: true })
    navigate(operation === 'recovery' ? '/recovery' : '/settings')
  }, [navigate, operation, queryClient, queryKey])
  const queryError = clientQuery.error
  const fatalError = deadForm
    ? deadForm
    : queryError
      ? queryError instanceof ActivationError
        ? queryError.message
        : activationSafeMessage(oryResponseStatus(queryError))
      : flowId
        ? null
        : 'Use the invitation link from your operator to continue.'

  return {
    flow: data?.form ?? null,
    isLoading: flowId !== null && clientQuery.isPending,
    isSubmitting: busy,
    error,
    fatalError,
    phase,
    submit,
    retryCleanup,
    restart,
  }
}
