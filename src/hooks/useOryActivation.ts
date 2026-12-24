import type { RecoveryFlow, SettingsFlow } from '@ory/client-fetch'
import { onlineManager, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  activationFormFields,
  activationSafeMessage,
  bindOryActivationSession,
  createUncachedOryClient,
  isOryRecoverySession,
  type OryActivationBinding,
  type OryActivationOperation,
  type OryActivationProjection,
  parseOryActivationFlow,
  projectOryActivationFlow,
  settingsFlowIdentity,
} from '@/auth/oryActivation'
import {
  cleanupOryActivation,
  readPriorOrySessionId,
  reconcileOryRecovery,
} from '@/auth/oryActivationSession'
import { getOryConfig } from '@/auth/oryConfig'
import { ORY_EARLIER_PASSWORD_SAVED } from '@/auth/oryForm'
import { writeOryPassword } from '@/auth/oryPasswordWrite'
import { submitOryRecovery } from '@/auth/oryRecoverySubmit'
import { oryResponseStatus } from '@/auth/oryResponse'
import { createOryFrontendApi } from '@/auth/providers/ory'
import { useOryExit } from '@/hooks/useOryExit'
import { getSelectedOrganization, subscribeSelectedOrganization } from '@/lib/organization'

interface FormHandle {
  current: HTMLFormElement | null
}

type ActivationData = OryActivationProjection
type ActivationPhase = 'form' | 'cleanup' | 'complete' | 'session-changed'
/** Which write Kratos holds: the one just typed, or one whose answer was lost. */
export type OrySavedPassword = 'current' | 'earlier' | null

class ActivationError extends Error {}
/** A dead screen that is good news: the password is already set. */
class AlreadySavedError extends ActivationError {}

const UNCONFIRMED =
  'We could not confirm whether the password changed. Review the current form and submit a new value only when ready.'
const SAVED = 'Your password was saved. Sign in with your new password.'
const DEAD =
  'Your password was not changed and this form can no longer be used. Ask the operator for a new invitation.'
const DEAD_UNCONFIRMED =
  'We could not confirm whether your password changed, and this form can no longer be used. Try signing in with the new password, or ask the operator for a new invitation.'
const USED_UP =
  'This invitation can no longer be used: it was already used, has expired or was tried too many times. Ask the operator for a new invitation.'

export function useOryActivation(
  operation: OryActivationOperation,
  flowId: string | null,
  formRef: FormHandle,
  navigateToLogin: (saved: OrySavedPassword) => void,
  navigateToSettings: (flowId: string) => Promise<void>,
  restartSettings: (flowId: string) => Promise<void>,
  initialError: string | null
) {
  const queryClient = useQueryClient()
  const generation = useRef(0)
  const binding = useRef<OryActivationBinding | null>(null)
  const inFlight = useRef(false)
  const activeForm = useRef(false)
  const revision = useRef(0)
  const unconfirmed = useRef(false)
  const saved = useRef<OrySavedPassword>(null)
  const flowIdentity = useRef<string | null>(null)
  const cleanupRef = useRef<() => Promise<void>>(async () => undefined)
  const [phase, setPhase] = useState<ActivationPhase>('form')
  const [bindingReady, setBindingReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(initialError)
  const [deadForm, setDeadForm] = useState<string | null>(null)
  // Stable, so callbacks built on it do not change on every render.
  const queryKey = useMemo(
    () => ['ory-activation', operation, flowId ?? 'missing'] as const,
    [operation, flowId]
  )
  const clientQuery = useQuery<ActivationData>({
    queryKey,
    // Removing the query while it is observed would otherwise fetch it again.
    enabled: flowId !== null && phase !== 'session-changed',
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
      if (operation === 'settings') {
        flowIdentity.current = settingsFlowIdentity(flow as SettingsFlow)
        if (String(flow.state) === 'success') {
          saved.current = 'current'
          throw new AlreadySavedError(SAVED)
        }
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
  // Every answer to a submit gets a new revision, so the form focuses and announces it again.
  const installFlow = useCallback(
    (nextOperation: OryActivationOperation, flow: RecoveryFlow | SettingsFlow): ActivationData => {
      const next = projectOryActivationFlow(nextOperation, flow, getOryConfig().sdkUrl)
      revision.current += 1
      return { ...next, form: { ...next.form, revision: revision.current } }
    },
    []
  )
  const submit = useCallback(async (): Promise<void> => {
    if (inFlight.current || !data || !formRef.current?.isConnected) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    const requestGeneration = generation.current
    const fields = activationFormFields(formRef.current)
    const repeat = (message: string): void => {
      revision.current += 1
      setSafeFlow({ ...data, form: { ...data.form, revision: revision.current } })
      setError(message)
    }
    try {
      if (!onlineManager.isOnline()) {
        repeat('Your device is offline. Reconnect and try again. Nothing was sent.')
        return
      }
      if (data.expiresAt <= Date.now()) {
        formRef.current.reset()
        setDeadForm(activationSafeMessage(410))
        return
      }
      const client = await createOryFrontendApi()
      const isCurrent = () =>
        requestGeneration === generation.current && Boolean(formRef.current?.isConnected)
      if (operation === 'recovery') {
        const priorSessionId = await readPriorOrySessionId()
        if (!isCurrent()) return
        const result = await submitOryRecovery(client, {
          flowId: data.id,
          csrfToken: data.csrfToken,
          fields,
          isCurrent,
          reconcile: (id) => reconcileOryRecovery(id, priorSessionId),
        })
        if (result.kind === 'superseded') return
        if (result.kind === 'settings') {
          await navigateToSettings(result.flowId)
        } else if (result.kind === 'flow') {
          setSafeFlow(installFlow('recovery', result.flow))
          formRef.current?.reset()
          if (result.message) setError(result.message)
        } else if (result.kind === 'dead') {
          formRef.current?.reset()
          setDeadForm(result.message)
        } else {
          repeat(result.message)
        }
        return
      }

      const original = binding.current
      if (!original || original.generation !== requestGeneration) {
        markSessionChanged()
        return
      }
      const outcome = await writeOryPassword({
        client,
        flowId: data.id,
        csrfToken: data.csrfToken,
        fields,
        binding: original,
        isCurrent,
        reconcileFirst: unconfirmed.current,
      })
      if (outcome.kind === 'superseded' || !isCurrent()) return
      if (outcome.kind === 'session-changed') {
        markSessionChanged()
        return
      }
      if (outcome.kind === 'restart') {
        await restartSettings(outcome.flowId)
        return
      }
      formRef.current?.reset()
      if (outcome.kind === 'saved' || outcome.kind === 'saved-earlier') {
        const earlier = outcome.kind === 'saved-earlier'
        saved.current = earlier ? 'earlier' : 'current'
        setPhase('cleanup')
        const result = earlier ? ORY_EARLIER_PASSWORD_SAVED : 'Password set.'
        setError(`${result} Ending the temporary invitation session before sign-in.`)
        inFlight.current = false
        await cleanupRef.current()
      } else if (outcome.kind === 'dead') {
        setDeadForm(outcome.unconfirmed ? DEAD_UNCONFIRMED : DEAD)
      } else if (outcome.kind === 'unconfirmed') {
        unconfirmed.current = true
        repeat(UNCONFIRMED)
      } else {
        unconfirmed.current = outcome.unconfirmed
        setSafeFlow(installFlow('settings', outcome.flow))
        if (outcome.unconfirmed) setError(UNCONFIRMED)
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
    restartSettings,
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
      const result = await cleanupOryActivation(
        original,
        () => requestGeneration === generation.current
      )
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
      navigateToLogin(saved.current)
    } catch (failure) {
      if (requestGeneration !== generation.current || phase === 'session-changed') return
      setError(
        failure instanceof ActivationError
          ? failure.message
          : 'Sign-out could not be verified. Retry cleanup to continue.'
      )
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }, [markSessionChanged, navigateToLogin, phase])
  cleanupRef.current = cleanup
  const retryCleanup = cleanup
  const queryError = clientQuery.error
  const queryStatus = oryResponseStatus(queryError)
  const usedUp = operation === 'recovery' && data?.state === 'choose_method'
  const fatalError = deadForm
    ? deadForm
    : usedUp
      ? USED_UP
      : queryError
        ? queryError instanceof ActivationError
          ? queryError.message
          : activationSafeMessage(queryStatus)
        : flowId
          ? null
          : 'Use the invitation link from your operator to continue.'
  // Only a read is repeated, and only when Kratos may answer differently next time.
  const canRetryLoad =
    !deadForm &&
    Boolean(queryError) &&
    !(queryError instanceof ActivationError) &&
    (queryStatus === undefined || queryStatus >= 500)

  const exit = useOryExit({
    enabled: fatalError !== null && phase === 'form',
    operation,
    flowId,
    binding,
    flowIdentity,
    generation,
    activeForm,
    onRecoverySession: () => setBindingReady(true),
    onSessionChanged: markSessionChanged,
  })

  return {
    flow: data?.form ?? null,
    isLoading: flowId !== null && phase !== 'session-changed' && clientQuery.isPending,
    isSubmitting: busy,
    error,
    fatalError,
    isAlreadySaved: queryError instanceof AlreadySavedError,
    canRetryLoad,
    retryLoad: () => void clientQuery.refetch(),
    exit: exit.exit,
    retryExit: exit.retry,
    endSession: cleanup,
    phase,
    submit,
    retryCleanup,
  }
}
