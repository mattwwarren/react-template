import type { RecoveryFlow, SettingsFlow } from '@ory/client-fetch'
import { onlineManager, useMutation } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  activationFormFields,
  activationSafeMessage,
  type OryActivationBinding,
  type OryActivationOperation,
  type OryActivationProjection,
  projectOryActivationFlow,
} from '@/auth/oryActivation'
import {
  activationCleanupFailureMessage,
  activationLoadFailure,
  activationSessionChangedMessage,
  activationValidationField,
  DEAD,
  DEAD_UNCONFIRMED,
  REPLACEMENT_CREATE_RETRY,
  UNCONFIRMED,
  USED_UP,
} from '@/auth/oryActivationMessages'
import {
  cleanupOryActivation,
  readPriorOrySessionId,
  reconcileOryRecovery,
} from '@/auth/oryActivationSession'
import { getOryConfig } from '@/auth/oryConfig'
import { ORY_EARLIER_PASSWORD_SAVED, OryFormError } from '@/auth/oryForm'
import {
  createOrySettingsReplacement,
  type OrySettingsReplacementOutcome,
  type OrySettingsReplacementRetryInput,
  writeOryPassword,
} from '@/auth/oryPasswordWrite'
import { submitOryRecovery } from '@/auth/oryRecoverySubmit'
import { oryResponseStatus } from '@/auth/oryResponse'
import { createOryFrontendApi } from '@/auth/providers/ory'
import { type OryActivationFormHandle, useOryActivationFlow } from '@/hooks/useOryActivationFlow'
import { useOryExit } from '@/hooks/useOryExit'
import { getSelectedOrganization, subscribeSelectedOrganization } from '@/lib/organization'

type ActivationPhase = 'form' | 'cleanup' | 'complete' | 'session-changed'
/** Which write Kratos holds: the one just typed, or one whose answer was lost. */
export type OrySavedPassword = 'current' | 'earlier' | null

export function useOryActivation(
  operation: OryActivationOperation,
  flowId: string | null,
  formRef: OryActivationFormHandle,
  navigateToLogin: (saved: OrySavedPassword) => void,
  navigateToSettings: (flowId: string) => Promise<void>,
  restartSettings: (flowId: string) => Promise<void>,
  initialError: string | null
) {
  const generation = useRef(0)
  const binding = useRef<OryActivationBinding | null>(null)
  const inFlight = useRef(false)
  const activeForm = useRef(false)
  const revision = useRef(0)
  const unconfirmed = useRef(false)
  const saved = useRef<OrySavedPassword>(null)
  const flowIdentity = useRef<string | null>(null)
  const cleanupRef = useRef<(mode: 'automatic' | 'manual') => Promise<void>>(async () => undefined)
  const [phase, setPhase] = useState<ActivationPhase>('form')
  const [bindingReady, setBindingReady] = useState(false)
  const [busy, setBusy] = useState(false)
  // Separate channels, so what one view says never leaks into another.
  const [formError, setFormError] = useState<string | null>(initialError)
  const [signOutError, setSignOutError] = useState<string | null>(null)
  // Which password Kratos holds, kept for every view that follows the write.
  const [savedNotice, setSavedNotice] = useState<string | null>(null)
  const [deadForm, setDeadForm] = useState<string | null>(null)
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
  const activationFlow = useOryActivationFlow({
    operation,
    flowId,
    enabled: flowId !== null && phase !== 'session-changed',
    formRef,
    generation,
    binding,
    activeForm,
    flowIdentity,
    onBindingReady: () => setBindingReady(true),
    onAlreadySaved: () => {
      saved.current = 'current'
    },
  })
  const data = activationFlow.data
  const queryError = activationFlow.error
  const setSafeFlow = activationFlow.setFlow
  const removeFlow = activationFlow.removeFlow
  const [replacementUnavailable, setReplacementUnavailable] = useState(false)
  const sessionChangedMessage = activationSessionChangedMessage(saved.current)
  const replacementMutation = useMutation<
    OrySettingsReplacementOutcome,
    Error,
    OrySettingsReplacementRetryInput
  >({
    mutationFn: ({ client, binding: original, isCurrent }) =>
      createOrySettingsReplacement(client, original, isCurrent),
    retry: false,
  })
  const markSessionChanged = useCallback((): void => {
    generation.current += 1
    binding.current = null
    setBindingReady(false)
    setPhase('session-changed')
    formRef.current?.reset()
    removeFlow()
  }, [formRef, removeFlow])
  // Every answer to a submit gets a new revision, so the form focuses and announces it again.
  const installFlow = useCallback(
    (
      nextOperation: OryActivationOperation,
      flow: RecoveryFlow | SettingsFlow
    ): OryActivationProjection => {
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
    setFormError(null)
    const requestGeneration = generation.current
    const fields = activationFormFields(formRef.current)
    const repeat = (message: string, fieldName?: 'code' | 'password'): void => {
      revision.current += 1
      setSafeFlow({
        ...data,
        form: {
          ...data.form,
          nodes: fieldName
            ? data.form.nodes.map((node) => ({
                ...node,
                messages: node.name === fieldName ? [message] : [],
              }))
            : data.form.nodes,
          messages: fieldName ? [] : data.form.messages,
          revision: revision.current,
        },
      })
      setFormError(fieldName ? null : message)
    }
    try {
      if (!onlineManager.isOnline()) {
        repeat('Your device is offline. Reconnect and try again. Nothing was sent.')
        return
      }
      if (data.expiresAt <= Date.now()) {
        formRef.current.reset()
        setDeadForm(unconfirmed.current ? DEAD_UNCONFIRMED : activationSafeMessage(410))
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
          if (result.message) setFormError(result.message)
        } else if (result.kind === 'dead') {
          formRef.current?.reset()
          setDeadForm(result.message)
        } else if (result.kind === 'error') {
          repeat(result.message, activationValidationField(result.message) ?? undefined)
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
        setSavedNotice(earlier ? ORY_EARLIER_PASSWORD_SAVED : 'Password set.')
        inFlight.current = false
        await cleanupRef.current('automatic')
      } else if (outcome.kind === 'replacement-retryable') {
        setFormError(null)
        setReplacementUnavailable(true)
      } else if (outcome.kind === 'dead') {
        setReplacementUnavailable(false)
        setDeadForm(outcome.unconfirmed ? DEAD_UNCONFIRMED : DEAD)
      } else if (outcome.kind === 'unconfirmed') {
        unconfirmed.current = true
        repeat(UNCONFIRMED)
      } else {
        unconfirmed.current = outcome.unconfirmed
        setSafeFlow(installFlow('settings', outcome.flow))
        if (outcome.unconfirmed) setFormError(UNCONFIRMED)
      }
    } catch (failure) {
      if (failure instanceof OryFormError) {
        repeat(failure.message, activationValidationField(failure.message) ?? undefined)
      } else {
        setFormError(activationSafeMessage(oryResponseStatus(failure)))
      }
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
  const retryReplacement = useCallback(async (): Promise<void> => {
    const original = binding.current
    if (inFlight.current || !replacementUnavailable) return
    if (!original || original.generation !== generation.current) {
      markSessionChanged()
      return
    }

    inFlight.current = true
    setBusy(true)
    setSignOutError(null)
    const requestGeneration = generation.current
    const isCurrent = () => requestGeneration === generation.current && activeForm.current
    try {
      const client = await createOryFrontendApi()
      if (!isCurrent()) return
      const outcome = await replacementMutation.mutateAsync({
        client,
        binding: original,
        isCurrent,
      })
      if (outcome.kind === 'superseded' || !isCurrent()) return
      if (outcome.kind === 'restart') {
        setReplacementUnavailable(false)
        await restartSettings(outcome.flowId)
      } else if (outcome.kind === 'session-changed') {
        markSessionChanged()
      } else if (outcome.kind === 'dead') {
        setReplacementUnavailable(false)
        setDeadForm(DEAD)
      }
    } catch {
      if (isCurrent()) setReplacementUnavailable(true)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }, [markSessionChanged, replacementMutation, replacementUnavailable, restartSettings])
  const cleanup = useCallback(
    async (mode: 'automatic' | 'manual' = 'automatic'): Promise<void> => {
      const original = binding.current
      if (inFlight.current || !original || original.generation !== generation.current) {
        if (!original) markSessionChanged()
        return
      }
      inFlight.current = true
      setBusy(true)
      setSignOutError(null)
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
        if (result.status === 'failed') {
          setSignOutError(activationCleanupFailureMessage(result.message, mode))
          return
        }
        binding.current = null
        setBindingReady(false)
        setPhase('complete')
        navigateToLogin(saved.current)
      } catch {
        if (requestGeneration !== generation.current || phase === 'session-changed') return
        setSignOutError(activationCleanupFailureMessage('Sign-out could not be verified.', mode))
      } finally {
        inFlight.current = false
        setBusy(false)
      }
    },
    [markSessionChanged, navigateToLogin, phase]
  )
  cleanupRef.current = cleanup
  const retryCleanup = useCallback(() => cleanup('automatic'), [cleanup])
  const endSession = useCallback(() => cleanup('manual'), [cleanup])
  const usedUp = operation === 'recovery' && data?.state === 'choose_method'
  const loadFailure = queryError ? activationLoadFailure(queryError) : null
  const canRetryLoad = !deadForm && !replacementUnavailable && Boolean(loadFailure?.retryable)
  const fatalError = replacementUnavailable
    ? REPLACEMENT_CREATE_RETRY
    : deadForm
      ? deadForm
      : usedUp
        ? USED_UP
        : loadFailure
          ? loadFailure.message
          : flowId
            ? null
            : 'Use the invitation link from your operator to continue.'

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
    flow: replacementUnavailable ? null : (data?.form ?? null),
    isLoading: flowId !== null && phase !== 'session-changed' && activationFlow.isPending,
    isSubmitting: busy,
    formError,
    signOutError,
    savedNotice,
    sessionChangedMessage,
    fatalError,
    isAlreadySaved: activationFlow.isAlreadySaved,
    canRetryLoad,
    replacementUnavailable,
    retryLoad: () => void activationFlow.refetch(),
    retryReplacement,
    exit: exit.exit,
    retryExit: exit.retry,
    endSession,
    phase,
    submit,
    retryCleanup,
  }
}
