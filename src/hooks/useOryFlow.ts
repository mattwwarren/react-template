import type { FrontendApi, LoginFlow, RecoveryFlow, RegistrationFlow } from '@ory/client-fetch'
import { onlineManager, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useRef, useState } from 'react'
import {
  activationSafeMessage,
  buildOryRecoveryCodeBody,
  type OryRecoverySubmitResult,
  parseOryActivationFlow,
  recoveryRedirectFlowId,
  settingsTransitionFlowId,
} from '@/auth/oryActivation'
import { getOryConfig, OryConfigError } from '@/auth/oryConfig'
import {
  buildOryUpdateBody,
  extractOryCsrfToken,
  type OryFlowMode,
  OryFormError,
  type OryFormFieldValue,
  parseOryFlow,
  projectOryFlow,
} from '@/auth/oryForm'
import type { OrySessionCheckOutcome } from '@/auth/providers/ory'
import { createOryFrontendApi } from '@/auth/providers/ory'

export type OrySubmissionResult =
  | { status: 'submitted' }
  | { status: 'invalid' }
  | { status: 'expired' }
  | { status: 'unknown' }
  | { status: 'session-verified' }
  | { status: 'superseded' }
  /** `rejectionKept`: the form behind the retry already holds Kratos's rejection. */
  | { status: 'verification-failed'; message: string; rejectionKept: boolean }
  | { status: 'failed'; message?: string }

export interface OryFlowFormHandle {
  current: HTMLFormElement | null
}

export function oryResponseStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('response' in error)) return undefined
  const response = error.response
  return typeof response === 'object' &&
    response !== null &&
    'status' in response &&
    typeof response.status === 'number'
    ? response.status
    : undefined
}

class OrySessionExistsError extends Error {}

class OryOfflineError extends Error {}

export function isOryTransportFailure(error: unknown): boolean {
  if (error instanceof TypeError) return true
  return (
    typeof error === 'object' && error !== null && 'name' in error && error.name === 'FetchError'
  )
}

export async function oryResponseBody(error: unknown): Promise<unknown> {
  if (typeof error !== 'object' || error === null || !('response' in error)) return null
  const response = error.response
  if (typeof response !== 'object' || response === null || !('clone' in response)) return null
  const clone = response.clone
  if (typeof clone !== 'function') return null
  try {
    return await clone.call(response).json()
  } catch {
    return null
  }
}

async function isSessionAlreadyAvailable(error: unknown): Promise<boolean> {
  if (oryResponseStatus(error) !== 400) return false
  const body = (await oryResponseBody(error)) as { error?: { id?: unknown } } | null
  return body?.error?.id === 'session_already_available'
}

async function disabledAccountMessage(error: unknown): Promise<string | null> {
  if (oryResponseStatus(error) !== 401) return null
  const body = await oryResponseBody(error)
  if (typeof body !== 'object' || body === null || !('error' in body)) return null
  const envelope = body.error
  if (
    typeof envelope === 'object' &&
    envelope !== null &&
    'reason' in envelope &&
    envelope.reason === 'This account was disabled.'
  ) {
    return 'This account is disabled. Contact your administrator for help.'
  }
  return null
}

async function validationFlow(
  error: unknown,
  mode: OryFlowMode
): Promise<LoginFlow | RegistrationFlow | null> {
  try {
    return parseOryFlow(mode, await oryResponseBody(error))
  } catch {
    return null
  }
}

export async function submitOryRecovery(
  client: FrontendApi,
  input: {
    flowId: string
    csrfToken: string
    fields: OryFormFieldValue[]
    isCurrent: () => boolean
    reconcile: (
      flowId: string
    ) => Promise<{ kind: 'settings'; flowId: string } | { kind: 'flow'; flow: RecoveryFlow }>
  }
): Promise<OryRecoverySubmitResult> {
  const { flowId, csrfToken, fields, isCurrent, reconcile } = input
  try {
    const response = await client.updateRecoveryFlowRaw({
      flow: flowId,
      updateRecoveryFlowBody: buildOryRecoveryCodeBody(fields, csrfToken),
    })
    const flow = parseOryActivationFlow('recovery', await response.raw.json()) as RecoveryFlow
    if (!isCurrent()) return { kind: 'superseded' }
    if (flow.state !== 'passed_challenge') {
      return flow.ui.messages?.length
        ? { kind: 'flow', flow }
        : {
            kind: 'flow',
            flow,
            message:
              'The invitation could not be confirmed. Ask the operator for a new invitation.',
          }
    }
    const transition = settingsTransitionFlowId(flow, window.location.origin)
    if (transition) return { kind: 'settings', flowId: transition }
    const outcome = await reconcile(flowId)
    if (!isCurrent()) return { kind: 'superseded' }
    return outcome.kind === 'settings'
      ? outcome
      : {
          kind: 'flow',
          flow: outcome.flow,
          message: 'We could not confirm the code. Check the invitation before trying again.',
        }
  } catch (failure) {
    const status = oryResponseStatus(failure)
    if (status === 422) {
      const flowIdFromRedirect = recoveryRedirectFlowId(
        await oryResponseBody(failure),
        window.location.origin
      )
      if (!isCurrent()) return { kind: 'superseded' }
      if (flowIdFromRedirect) return { kind: 'settings', flowId: flowIdFromRedirect }
    }
    if (status === 400) {
      try {
        const flow = parseOryActivationFlow(
          'recovery',
          await oryResponseBody(failure)
        ) as RecoveryFlow
        return isCurrent() ? { kind: 'flow', flow } : { kind: 'superseded' }
      } catch {
        // Keep only the safe status message when Kratos did not return a usable flow.
      }
    }
    if (isOryTransportFailure(failure)) {
      const outcome = await reconcile(flowId)
      if (!isCurrent()) return { kind: 'superseded' }
      return outcome.kind === 'settings'
        ? outcome
        : {
            kind: 'flow',
            flow: outcome.flow,
            message: 'We could not confirm the code. Check the invitation before trying again.',
          }
    }
    return { kind: 'error', message: activationSafeMessage(status) }
  }
}

function formFields(form: HTMLFormElement): OryFormFieldValue[] {
  return Array.from(form.elements).flatMap((element): OryFormFieldValue[] => {
    if (
      !(
        element instanceof HTMLInputElement ||
        element instanceof HTMLSelectElement ||
        element instanceof HTMLTextAreaElement
      )
    ) {
      return []
    }
    if (!element.name || element.disabled || element.type === 'hidden' || element.type === 'submit')
      return []
    if (element.type === 'checkbox' && element instanceof HTMLInputElement) {
      return [{ name: element.name, value: element.checked }]
    }
    if (element.type === 'number') {
      return element.value === '' ? [] : [{ name: element.name, value: Number(element.value) }]
    }
    return [{ name: element.name, value: element.value, required: element.required }]
  })
}

async function fetchFlow(mode: OryFlowMode, flowId: string | null) {
  const client = await createOryFrontendApi()
  try {
    if (mode === 'login') {
      return flowId
        ? await client.getLoginFlowRaw({ id: flowId })
        : await client.createBrowserLoginFlowRaw({})
    }
    return flowId
      ? await client.getRegistrationFlowRaw({ id: flowId })
      : await client.createBrowserRegistrationFlowRaw({})
  } catch (error) {
    if (await isSessionAlreadyAvailable(error)) throw new OrySessionExistsError()
    throw error
  }
}

export function useOryFlow(
  mode: OryFlowMode,
  flowId: string | null,
  form: OryFlowFormHandle,
  enabled: boolean,
  verifySession: () => Promise<OrySessionCheckOutcome>
) {
  const queryClient = useQueryClient()
  const revision = useRef(0)
  const [restartNonce, setRestartNonce] = useState(0)
  const [submissionMessage, setSubmissionMessage] = useState<string | null>(null)
  const [unknownOutcome, setUnknownOutcome] = useState(false)
  const [expiredOnSubmit, setExpiredOnSubmit] = useState(false)
  const queryKey = ['ory-flow', mode, flowId ?? 'new', restartNonce] as const
  const flowToResume = restartNonce === 0 ? flowId : null

  const query = useQuery({
    queryKey,
    queryFn: async () => {
      // Read as the load fails, so the words do not change when the connection does.
      const response = await fetchFlow(mode, flowToResume).catch((error: unknown) => {
        if (!onlineManager.isOnline() && isOryTransportFailure(error)) {
          throw new OryOfflineError('Your device is offline. Reconnect and try again.')
        }
        throw error
      })
      const rawFlow = parseOryFlow(mode, await response.raw.json())
      // The token travels with the flow it belongs to, so a screen that joins this fetch gets
      // both. It stays in the in-memory cache entry, which gcTime 0 drops with the screen.
      return {
        csrfToken: extractOryCsrfToken(rawFlow),
        view: projectOryFlow(mode, rawFlow, getOryConfig().sdkUrl),
      }
    },
    enabled: enabled && !unknownOutcome,
    // Offline must fail into the error states, not pause and send the password on reconnect.
    networkMode: 'always',
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
    staleTime: 0,
  })

  const mutation = useMutation<OrySubmissionResult, Error>({
    mutationFn: async () => {
      const activeForm = form.current
      if (!activeForm || !query.data) return { status: 'failed' }
      const { view: flow, csrfToken } = query.data
      if (flow.expiresAt <= Date.now()) return { status: 'expired' }
      // Checked before sending: a failure after this point may mean the request arrived.
      if (!onlineManager.isOnline()) {
        return {
          status: 'failed',
          message: 'Your device is offline, so nothing was sent. Reconnect and try again.',
        }
      }

      try {
        const fields = formFields(activeForm)
        if (mode === 'login') {
          const body = buildOryUpdateBody('login', fields, csrfToken, 'password')
          const client = await createOryFrontendApi()
          await client.updateLoginFlow({ flow: flow.id, updateLoginFlowBody: body })
        } else {
          const body = buildOryUpdateBody('registration', fields, csrfToken, 'password')
          const client = await createOryFrontendApi()
          await client.updateRegistrationFlow({ flow: flow.id, updateRegistrationFlowBody: body })
        }
        return { status: 'submitted' }
      } catch (error) {
        const status = oryResponseStatus(error)
        if (await isSessionAlreadyAvailable(error)) return { status: 'submitted' }
        if (mode === 'login') {
          const disabledMessage = await disabledAccountMessage(error)
          if (disabledMessage) return { status: 'failed', message: disabledMessage }
        }
        if (status === 400) {
          const updatedFlow = await validationFlow(error, mode)
          let checkFailure: string | null = null
          if (mode === 'login') {
            if (!activeForm.isConnected) return { status: 'superseded' }
            const session = await verifySession()
            if (!activeForm.isConnected || session.status === 'superseded') {
              return { status: 'superseded' }
            }
            if (session.status === 'authenticated') return { status: 'session-verified' }
            if (session.status === 'failed') checkFailure = session.message
          }
          // A failed check still keeps the rejected flow; the retry view hides it until then.
          const settle = (status: 'invalid' | 'failed'): OrySubmissionResult =>
            checkFailure === null
              ? { status }
              : {
                  status: 'verification-failed',
                  message: checkFailure,
                  rejectionKept: status === 'invalid',
                }
          if (!updatedFlow) return settle('failed')
          // A screen that was left takes its form out of the document. Its late answer is
          // dropped: a reopened screen may share this key, and writing a removed entry would
          // create it again with the app's default retention.
          if (!activeForm.isConnected) return { status: 'superseded' }
          try {
            revision.current += 1
            queryClient.setQueryData(queryKey, {
              csrfToken: extractOryCsrfToken(updatedFlow),
              view: {
                ...projectOryFlow(mode, updatedFlow, getOryConfig().sdkUrl),
                revision: revision.current,
              },
            })
            return settle('invalid')
          } catch {
            return settle('failed')
          }
        }
        if (status === 403 || status === 404 || status === 410) return { status: 'expired' }
        if (mode === 'registration' && isOryTransportFailure(error)) return { status: 'unknown' }
        if (error instanceof OryFormError) return { status: 'failed', message: error.message }
        return { status: 'failed' }
      }
    },
    networkMode: 'always',
    retry: false,
  })

  const submit = useCallback(async (): Promise<OrySubmissionResult> => {
    setSubmissionMessage(null)
    const result = await mutation.mutateAsync()
    if (result.status === 'unknown') {
      setUnknownOutcome(true)
      setSubmissionMessage(
        'We could not confirm account creation. Sign in to check before trying again.'
      )
    } else if (result.status === 'expired') {
      setExpiredOnSubmit(true)
    } else if (result.status === 'failed') {
      setSubmissionMessage(result.message ?? 'We could not submit this form. Try again.')
    }
    return result
  }, [mutation])

  const restart = useCallback(() => {
    setSubmissionMessage(null)
    setUnknownOutcome(false)
    setExpiredOnSubmit(false)
    mutation.reset()
    setRestartNonce((nonce) => nonce + 1)
  }, [mutation])

  const errorStatus = oryResponseStatus(query.error)
  const expired =
    expiredOnSubmit || errorStatus === 403 || errorStatus === 404 || errorStatus === 410
  const failedToLoad = query.error !== null && !(query.error instanceof OrySessionExistsError)

  return {
    flow: query.data?.view,
    isLoading: query.isPending,
    sessionExists: query.error instanceof OrySessionExistsError,
    isSubmitting: mutation.isPending,
    /** Replaces the form: the flow is gone or never arrived. */
    fatalError: expired
      ? 'This flow has expired. Start a new flow to continue.'
      : query.error instanceof OryConfigError || query.error instanceof OryOfflineError
        ? query.error.message
        : failedToLoad
          ? 'The Ory flow could not be loaded. Check the connection and try again.'
          : null,
    /** Shown beside the form, which stays usable. */
    submitError: submissionMessage,
    unknownOutcome,
    restart,
    submit,
  }
}
