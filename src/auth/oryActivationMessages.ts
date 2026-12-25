import { activationSafeMessage } from './oryActivation'
import { ORY_EARLIER_PASSWORD_SAVED, OryFormError } from './oryForm'
import { oryResponseStatus } from './oryResponse'

// What the invitation screens say about an outcome.
export const ACTIVATION_LOAD_RETRY =
  'We could not load your invitation details. Select Try again to reload them.'
export const ACTIVATION_MANUAL_SIGN_OUT_FORM_FAILURE =
  'Sign-out could not be verified. You can continue setting your password.'
export const REPLACEMENT_CREATE_RETRY =
  'Your password was not changed. We could not load a new password form. Select Retry loading password form to try again.'
export const UNCONFIRMED =
  'We could not confirm whether the password changed. Review the current form and submit a new value only when ready.'
export const SAVED = 'Your password was saved. Sign in with your new password.'
export const DEAD =
  'Your password was not changed and this form can no longer be used. Ask the operator for a new invitation.'
export const DEAD_UNCONFIRMED =
  'We could not confirm whether your password changed, and this form can no longer be used. Try signing in with the new password, or ask the operator for a new invitation.'
export const USED_UP =
  'This invitation can no longer be used: it was already used, has expired or was tried too many times. Ask the operator for a new invitation.'
export const SESSION_CHANGED =
  'Your sign-in changed during activation. We left the current session and organization selection intact. Open a new invitation or contact the operator.'
const SAVED_SESSION_CHANGE =
  'Your sign-in changed during activation. We left the current session and organization selection intact.'
export const PASSWORD_SAVED_SESSION_CHANGED = `Your password was saved. ${SAVED_SESSION_CHANGE} Sign in with your new password.`
export const EARLIER_PASSWORD_SAVED_SESSION_CHANGED = `${ORY_EARLIER_PASSWORD_SAVED} ${SAVED_SESSION_CHANGE} Sign in with the earlier password.`
export const INVITATION_VERIFICATION_FAILED =
  'We could not verify this invitation. Ask the operator for a new invitation.'

/** An actionable activation notice deliberately authored for the invitee. */
export class OryActivationNotice extends OryFormError {}

/** Removes projection diagnostics while preserving intentional notices and field guidance. */
export function activationErrorMessage(failure: unknown): string {
  if (failure instanceof OryActivationNotice) return failure.message
  if (failure instanceof OryFormError) {
    return failure.field ? failure.message : INVITATION_VERIFICATION_FAILED
  }
  return activationSafeMessage(oryResponseStatus(failure))
}

export function activationSessionChangedMessage(saved: 'current' | 'earlier' | null): string {
  return saved === 'earlier'
    ? EARLIER_PASSWORD_SAVED_SESSION_CHANGED
    : saved === 'current'
      ? PASSWORD_SAVED_SESSION_CHANGED
      : SESSION_CHANGED
}

export function activationCleanupFailureMessage(
  reason: string,
  mode: 'automatic' | 'manual'
): string {
  return `${reason} ${
    mode === 'automatic'
      ? 'Select Retry cleanup to try signing out again.'
      : 'Select Sign out and go to sign in to try signing out again.'
  }`
}

export function activationLoadFailure(failure: unknown): {
  message: string
  retryable: boolean
} {
  const status = oryResponseStatus(failure)
  // Only our own verdicts and Kratos refusals are final; an unreadable answer may not repeat.
  const retryable = !(failure instanceof OryFormError) && (status === undefined || status >= 500)
  return {
    message: retryable ? ACTIVATION_LOAD_RETRY : activationErrorMessage(failure),
    retryable,
  }
}
