import type { LoginFlow, RegistrationFlow } from '@ory/client-fetch'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useRef, useState } from 'react'
import { getOryConfig } from '@/auth/oryConfig'
import {
  buildOryUpdateBody,
  extractOryCsrfToken,
  type OryFlowMode,
  parseOryFlow,
  projectOryFlow,
} from '@/auth/oryForm'
import { createOryFrontendApi } from '@/auth/providers/ory'

export type OrySubmissionResult =
  | { status: 'submitted' }
  | { status: 'invalid' }
  | { status: 'expired' }
  | { status: 'unknown' }
  | { status: 'failed'; message?: string }

export interface OryFlowFormHandle {
  current: HTMLFormElement | null
}

function statusOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('response' in error)) return undefined
  const response = error.response
  if (typeof response !== 'object' || response === null || !('status' in response)) return undefined
  return typeof response.status === 'number' ? response.status : undefined
}

async function validationFlow(
  error: unknown,
  mode: OryFlowMode
): Promise<LoginFlow | RegistrationFlow | null> {
  if (typeof error !== 'object' || error === null || !('response' in error)) return null
  const response = error.response
  if (typeof response !== 'object' || response === null || !('clone' in response)) return null
  const clone = response.clone
  if (typeof clone !== 'function') return null
  try {
    const body: unknown = await clone.call(response).json()
    return parseOryFlow(mode, body)
  } catch {
    return null
  }
}

function formFields(form: HTMLFormElement) {
  return Array.from(form.elements).flatMap((element) => {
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
    if (
      element instanceof HTMLInputElement &&
      ['checkbox', 'radio'].includes(element.type) &&
      !element.checked
    ) {
      return []
    }
    return [{ name: element.name, value: element.value, disabled: false }]
  })
}

export function useOryFlow(mode: OryFlowMode, flowId: string | null, form: OryFlowFormHandle) {
  const queryClient = useQueryClient()
  const csrfToken = useRef('')
  const [restartNonce, setRestartNonce] = useState(0)
  const [submissionMessage, setSubmissionMessage] = useState<string | null>(null)
  const [unknownOutcome, setUnknownOutcome] = useState(false)
  const queryKey = ['ory-flow', mode, flowId ?? 'new', restartNonce] as const
  const flowToResume = restartNonce === 0 ? flowId : null

  const query = useQuery({
    queryKey,
    queryFn: async () => {
      const client = await createOryFrontendApi()
      const response =
        mode === 'login'
          ? flowToResume
            ? await client.getLoginFlowRaw({ id: flowToResume })
            : await client.createBrowserLoginFlowRaw({})
          : flowToResume
            ? await client.getRegistrationFlowRaw({ id: flowToResume })
            : await client.createBrowserRegistrationFlowRaw({})
      const rawFlow = parseOryFlow(mode, await response.raw.json())
      csrfToken.current = extractOryCsrfToken(rawFlow)
      return projectOryFlow(mode, rawFlow, getOryConfig().sdkUrl)
    },
    enabled: !unknownOutcome,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
    staleTime: 0,
  })

  const mutation = useMutation<OrySubmissionResult, Error>({
    mutationFn: async () => {
      const activeForm = form.current
      const flow = query.data
      if (!activeForm || !flow) return { status: 'failed' }
      if (flow.expiresAt <= Date.now()) return { status: 'expired' }

      try {
        const fields = formFields(activeForm)
        if (mode === 'login') {
          const body = buildOryUpdateBody('login', fields, csrfToken.current, 'password')
          const client = await createOryFrontendApi()
          await client.updateLoginFlow({ flow: flow.id, updateLoginFlowBody: body })
        } else {
          const body = buildOryUpdateBody('registration', fields, csrfToken.current, 'password')
          const client = await createOryFrontendApi()
          await client.updateRegistrationFlow({ flow: flow.id, updateRegistrationFlowBody: body })
        }
        return { status: 'submitted' }
      } catch (error) {
        const status = statusOf(error)
        if (status === 400) {
          const updatedFlow = await validationFlow(error, mode)
          if (!updatedFlow) return { status: 'failed' }
          try {
            csrfToken.current = extractOryCsrfToken(updatedFlow)
            queryClient.setQueryData(
              queryKey,
              projectOryFlow(mode, updatedFlow, getOryConfig().sdkUrl)
            )
            return { status: 'invalid' }
          } catch {
            return { status: 'failed' }
          }
        }
        if (status === 403 || status === 404 || status === 410) return { status: 'expired' }
        const isTransportFailure =
          error instanceof TypeError ||
          (typeof error === 'object' &&
            error !== null &&
            'name' in error &&
            error.name === 'FetchError')
        if (mode === 'registration' && isTransportFailure) return { status: 'unknown' }
        if (
          error instanceof Error &&
          [
            'The Ory password method is required for this form.',
            'The Ory browser CSRF token is missing.',
            'Enter a password to continue.',
            'Enter your email address to continue.',
            'The Ory registration flow did not provide any supported identity fields.',
            'The Ory registration flow included an invalid trait path.',
            'The Ory registration flow included an unsupported trait path.',
            'The Ory registration flow included conflicting trait paths.',
          ].includes(error.message)
        ) {
          return { status: 'failed', message: error.message }
        }
        return { status: 'failed' }
      }
    },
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
      setSubmissionMessage('This flow has expired. Start a new flow to continue.')
    } else if (result.status === 'failed') {
      setSubmissionMessage(result.message ?? 'We could not submit this form. Try again.')
    }
    return result
  }, [mutation])

  const restart = useCallback(() => {
    csrfToken.current = ''
    setSubmissionMessage(null)
    setUnknownOutcome(false)
    mutation.reset()
    setRestartNonce((nonce) => nonce + 1)
  }, [mutation])

  const recheckUnknownRegistration = useCallback(() => {
    setUnknownOutcome(false)
    setRestartNonce((nonce) => nonce + 1)
  }, [])

  const errorStatus = statusOf(query.error)
  const expired = errorStatus === 403 || errorStatus === 404 || errorStatus === 410
  const errorMessage = expired
    ? 'This flow has expired. Start a new flow to continue.'
    : query.error
      ? 'The Ory flow could not be loaded. Check the connection and try again.'
      : submissionMessage

  return {
    flow: query.data,
    isLoading: query.isLoading,
    isSubmitting: mutation.isPending,
    error: errorMessage,
    expired,
    unknownOutcome,
    restart,
    submit,
    recheckUnknownRegistration,
  }
}
