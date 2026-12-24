import type { FrontendApi, RecoveryFlow, Session, SettingsFlow } from '@ory/client-fetch'
import { clearSelectedOrganization, getSelectedOrganization } from '@/lib/organization'
import {
  bindOryActivationSession,
  compareOryActivationSession,
  createUncachedOryClient,
  isOryRecoverySession,
  type OryActivationBinding,
  parseOryActivationFlow,
  settingsFlowIdentity,
  settingsTransitionFlowId,
} from './oryActivation'
import { oryResponseStatus } from './oryResponse'
import { recheckOrySession } from './providers/ory'

export type OryActivationCleanupResult =
  | { status: 'complete' }
  | { status: 'session-changed' }
  | { status: 'superseded' }
  | { status: 'failed'; message: string }

/** Signed out is an answer, not a failure. */
export async function readOrySession(client: FrontendApi): Promise<Session | null> {
  try {
    return await client.toSession()
  } catch (failure) {
    if (oryResponseStatus(failure) === 401) return null
    throw failure
  }
}

export type OryExit = 'end-recovery-session' | 'sign-in' | 'session-changed'

/**
 * What leaving a dead activation screen takes. A temporary recovery session would carry a plain
 * link to sign-in straight into the app, so it has to be ended first.
 */
export async function probeOryExit(
  bound: OryActivationBinding | null,
  identityId: string | null,
  generation: number
): Promise<{ exit: OryExit; binding: OryActivationBinding | null }> {
  const session = await readOrySession(await createUncachedOryClient())
  if (!session) {
    // The auth store may still hold the ended session, and /login redirects on it.
    const ordered = await recheckOrySession()
    if (ordered.status !== 'signed-out') throw new Error('Sign-out could not be verified.')
    return { exit: 'sign-in', binding: bound }
  }
  if (bound && compareOryActivationSession(bound, session) !== 'match')
    return { exit: 'session-changed', binding: null }
  const owner = identityId ?? session.identity?.id ?? null
  if (!owner || !isOryRecoverySession(session, owner)) return { exit: 'sign-in', binding: bound }
  const binding =
    bound ?? bindOryActivationSession(session, owner, getSelectedOrganization(), generation)
  return { exit: 'end-recovery-session', binding }
}

/** The session id before a code submit: null when signed out, undefined when unreadable. */
export async function readPriorOrySessionId(): Promise<string | null | undefined> {
  try {
    return (await readOrySession(await createUncachedOryClient()))?.id ?? null
  } catch {
    return undefined
  }
}

export async function reconcileOryRecovery(
  flowId: string,
  priorSessionId: string | null | undefined
): Promise<{ kind: 'settings'; flowId: string } | { kind: 'flow'; flow: RecoveryFlow }> {
  const client = await createUncachedOryClient()
  const response = await client.getRecoveryFlowRaw({ id: flowId })
  const flow = parseOryActivationFlow('recovery', await response.raw.json()) as RecoveryFlow
  if (flow.state !== 'passed_challenge') return { kind: 'flow', flow }
  const session = await readOrySession(client)
  // Only a session this submit created is its result; an older one may be someone else's.
  if (
    priorSessionId === undefined ||
    !session ||
    session.id === priorSessionId ||
    !isOryRecoverySession(session, session.identity?.id ?? null)
  ) {
    return { kind: 'flow', flow }
  }
  const transition = settingsTransitionFlowId(flow, window.location.origin)
  if (transition) return { kind: 'settings', flowId: transition }
  const settingsResponse = await client.createBrowserSettingsFlowRaw({})
  const settings = parseOryActivationFlow(
    'settings',
    await settingsResponse.raw.json()
  ) as SettingsFlow
  if (settingsFlowIdentity(settings) !== session.identity?.id)
    throw new Error('The invitation session did not match the password flow.')
  return { kind: 'settings', flowId: settings.id }
}

export async function cleanupOryActivation(
  binding: OryActivationBinding,
  isCurrent: () => boolean
): Promise<OryActivationCleanupResult> {
  try {
    const client = await createUncachedOryClient()
    if (!isCurrent()) return { status: 'superseded' }
    const readSession = () => readOrySession(client)
    const first = await readSession()
    if (!isCurrent()) return { status: 'superseded' }
    if (first && compareOryActivationSession(binding, first) !== 'match')
      return { status: 'session-changed' }
    if (first) {
      const logout = await client.createBrowserLogoutFlow()
      if (!isCurrent()) return { status: 'superseded' }
      if (!logout.logout_token)
        return { status: 'failed', message: 'The sign-out flow was incomplete. Retry cleanup.' }
      const beforeCompletion = await readSession()
      if (!isCurrent()) return { status: 'superseded' }
      if (beforeCompletion && compareOryActivationSession(binding, beforeCompletion) !== 'match')
        return { status: 'session-changed' }
      if (beforeCompletion) {
        try {
          await client.updateLogoutFlow({ token: logout.logout_token })
        } catch {
          const afterFailure = await readSession()
          if (!isCurrent()) return { status: 'superseded' }
          if (afterFailure && compareOryActivationSession(binding, afterFailure) !== 'match')
            return { status: 'session-changed' }
          if (afterFailure)
            return { status: 'failed', message: 'Sign-out could not be verified. Retry cleanup.' }
        }
      }
    }

    const ordered = await recheckOrySession()
    if (!isCurrent()) return { status: 'superseded' }
    if (ordered.status === 'authenticated') {
      const current = await readSession()
      if (!isCurrent()) return { status: 'superseded' }
      if (current && compareOryActivationSession(binding, current) !== 'match')
        return { status: 'session-changed' }
      return { status: 'failed', message: 'The invitation session is still active. Retry cleanup.' }
    }
    if (ordered.status !== 'signed-out')
      return {
        status: 'failed',
        message:
          ordered.status === 'failed'
            ? ordered.message
            : 'Sign-out verification changed. Retry cleanup to continue.',
      }
    const finalRead = await readSession()
    if (!isCurrent()) return { status: 'superseded' }
    if (finalRead && compareOryActivationSession(binding, finalRead) !== 'match')
      return { status: 'session-changed' }
    if (finalRead)
      return { status: 'failed', message: 'The invitation session is still active. Retry cleanup.' }
    if (
      binding.organizationId &&
      binding.selectionValid &&
      getSelectedOrganization() === binding.organizationId
    ) {
      clearSelectedOrganization()
    }
    return { status: 'complete' }
  } catch {
    return {
      status: 'failed',
      message: 'Sign-out could not be verified. Retry cleanup to continue.',
    }
  }
}
