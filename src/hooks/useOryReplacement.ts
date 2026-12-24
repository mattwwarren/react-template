import { useMutation } from '@tanstack/react-query'
import { useCallback, useState } from 'react'
import type { OryActivationBinding } from '@/auth/oryActivation'
import { DEAD } from '@/auth/oryActivationMessages'
import {
  createOrySettingsReplacement,
  type OrySettingsReplacementOutcome,
  type OrySettingsReplacementRetryInput,
} from '@/auth/oryPasswordWrite'
import { createOryFrontendApi } from '@/auth/providers/ory'

interface Ref<T> {
  current: T
}

interface OryReplacementInput {
  binding: Ref<OryActivationBinding | null>
  generation: Ref<number>
  activeForm: Ref<boolean>
  inFlight: Ref<boolean>
  setBusy: (busy: boolean) => void
  setSignOutError: (message: string | null) => void
  setDeadForm: (message: string) => void
  markSessionChanged: () => void
  restartSettings: (flowId: string) => Promise<void>
}

/** Explicit retries of the fresh settings flow a rotated CSRF cookie calls for. */
export function useOryReplacement(input: OryReplacementInput) {
  const {
    binding,
    generation,
    activeForm,
    inFlight,
    setBusy,
    setSignOutError,
    setDeadForm,
    markSessionChanged,
    restartSettings,
  } = input
  const [unavailable, setUnavailable] = useState(false)
  // Counted so the screen can announce a failure whose wording did not change.
  const [failedRetries, setFailedRetries] = useState(0)
  const countFailure = useCallback(() => setFailedRetries((count) => count + 1), [])
  const mutation = useMutation<
    OrySettingsReplacementOutcome,
    Error,
    OrySettingsReplacementRetryInput
  >({
    mutationFn: ({ client, binding: original, isCurrent }) =>
      createOrySettingsReplacement(client, original, isCurrent),
    // Offline, a paused mutation would lock both exits and then create a flow on reconnect.
    networkMode: 'always',
    retry: false,
  })

  const retry = useCallback(async (): Promise<void> => {
    const original = binding.current
    if (inFlight.current || !unavailable) return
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
      const outcome = await mutation.mutateAsync({ client, binding: original, isCurrent })
      if (outcome.kind === 'superseded' || !isCurrent()) return
      if (outcome.kind === 'restart') {
        // The screen remounts on the new flow; clearing the failure first would flash the old form.
        await restartSettings(outcome.flowId)
      } else if (outcome.kind === 'session-changed') {
        markSessionChanged()
      } else if (outcome.kind === 'dead') {
        setUnavailable(false)
        setDeadForm(DEAD)
      } else {
        countFailure()
      }
    } catch {
      if (isCurrent()) countFailure()
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }, [
    activeForm,
    binding,
    countFailure,
    generation,
    inFlight,
    markSessionChanged,
    mutation,
    restartSettings,
    setBusy,
    setDeadForm,
    setSignOutError,
    unavailable,
  ])

  return { unavailable, setUnavailable, failedRetries, retry }
}
