// One recovery-code submit, and what can honestly be said about its answer.
import type { FrontendApi, RecoveryFlow } from '@ory/client-fetch'
import {
  activationSafeMessage,
  buildOryRecoveryCodeBody,
  type OryRecoverySubmitResult,
  parseOryActivationFlow,
  recoveryRedirectFlowId,
  settingsTransitionFlowId,
} from './oryActivation'
import { activationErrorMessage } from './oryActivationMessages'
import { OryFormError, type OryFormFieldValue } from './oryForm'
import {
  disabledAccountMessage,
  isOryTransportFailure,
  oryResponseBody,
  oryResponseStatus,
} from './oryResponse'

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
  // Keep local validation outside the SDK catch so its actionable message is not redacted.
  const updateRecoveryFlowBody = buildOryRecoveryCodeBody(fields, csrfToken)
  try {
    const response = await client.updateRecoveryFlowRaw({
      flow: flowId,
      updateRecoveryFlowBody,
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
    if (failure instanceof OryFormError) {
      return isCurrent()
        ? { kind: 'error', message: activationErrorMessage(failure), field: failure.field }
        : { kind: 'superseded' }
    }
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
    const disabled = await disabledAccountMessage(failure)
    if (disabled) return isCurrent() ? { kind: 'dead', message: disabled } : { kind: 'superseded' }
    // Refusals without a flow to render: a spent code, a flow that is gone.
    if (status && [400, 401, 403, 404, 410].includes(status))
      return { kind: 'dead', message: activationSafeMessage(410) }
    return { kind: 'error', message: activationSafeMessage(status) }
  }
}
