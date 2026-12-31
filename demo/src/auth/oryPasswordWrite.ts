// One password write on a recovery session, and what can honestly be said about it afterwards.
import type { FrontendApi, SettingsFlow } from '@ory/client-fetch'
import {
  buildOryPasswordBody,
  compareOryActivationSession,
  isOryRecoverySession,
  type OryActivationBinding,
  parseOryActivationFlow,
  projectOryActivationFlow,
  settingsFlowIdentity,
} from './oryActivation'
import { readOrySession } from './oryActivationSession'
import { getOryConfig } from './oryConfig'
import type { OryFormFieldValue } from './oryForm'
import { isOryTransportFailure, oryResponseBody, oryResponseStatus } from './oryResponse'
import { createUncachedOryClient } from './oryUncachedClient'

export type OryPasswordOutcome =
  | { kind: 'saved' }
  /** An earlier write had landed; the value just entered was not sent. */
  | { kind: 'saved-earlier' }
  | { kind: 'flow'; flow: SettingsFlow; unconfirmed: boolean }
  /** No write can come from this form again; an earlier one may still be unconfirmed. */
  | { kind: 'dead'; unconfirmed?: boolean }
  /** The CSRF cookie rotated: only a new settings flow can take a write. */
  | { kind: 'restart'; flowId: string }
  /** Creating the replacement failed temporarily; no password write was repeated. */
  | { kind: 'replacement-retryable' }
  | { kind: 'unconfirmed' }
  | { kind: 'session-changed' }
  | { kind: 'superseded' }

interface OryPasswordWrite {
  client: FrontendApi
  flowId: string
  csrfToken: string
  fields: OryFormFieldValue[]
  binding: OryActivationBinding
  isCurrent: () => boolean
  /** An earlier write was never confirmed, so read the flow before writing again. */
  reconcileFirst: boolean
}

async function readSettingsFlow(client: FrontendApi, id: string): Promise<SettingsFlow> {
  const response = await client.getSettingsFlowRaw({ id })
  return parseOryActivationFlow('settings', await response.raw.json()) as SettingsFlow
}

async function isCsrfViolation(failure: unknown): Promise<boolean> {
  const body = (await oryResponseBody(failure)) as { error?: { id?: unknown } } | null
  return body?.error?.id === 'security_csrf_violation'
}

export type OrySettingsReplacementOutcome =
  | { kind: 'restart'; flowId: string }
  | { kind: 'retryable' }
  | { kind: 'dead' }
  | { kind: 'session-changed' }
  | { kind: 'superseded' }

export interface OrySettingsReplacementRetryInput {
  client: FrontendApi
  binding: OryActivationBinding
  isCurrent: () => boolean
}

function isRetryableFailure(failure: unknown): boolean {
  const status = oryResponseStatus(failure)
  return isOryTransportFailure(failure) || (status !== undefined && status >= 500)
}

/** Rechecks the original session around creation of a fresh settings flow. */
export async function createOrySettingsReplacement(
  client: FrontendApi,
  binding: OryActivationBinding,
  isCurrent: () => boolean
): Promise<OrySettingsReplacementOutcome> {
  if (!isCurrent()) return { kind: 'superseded' }

  let before: Awaited<ReturnType<typeof readOrySession>>
  try {
    before = await readOrySession(await createUncachedOryClient())
  } catch (failure) {
    return isCurrent()
      ? isRetryableFailure(failure)
        ? { kind: 'retryable' }
        : { kind: 'dead' }
      : { kind: 'superseded' }
  }
  if (!isCurrent()) return { kind: 'superseded' }
  if (!before) return { kind: 'dead' }
  if (
    compareOryActivationSession(binding, before) !== 'match' ||
    !isOryRecoverySession(before, binding.identityId)
  ) {
    return { kind: 'session-changed' }
  }

  let response: Awaited<ReturnType<FrontendApi['createBrowserSettingsFlowRaw']>>
  try {
    response = await client.createBrowserSettingsFlowRaw({})
  } catch (failure) {
    return isCurrent()
      ? isRetryableFailure(failure)
        ? { kind: 'retryable' }
        : { kind: 'dead' }
      : { kind: 'superseded' }
  }
  if (!isCurrent()) return { kind: 'superseded' }

  // A connection lost mid-body throws a plain TypeError; a body that is not JSON does not.
  let payload: unknown
  try {
    payload = await response.raw.json()
  } catch (failure) {
    return isCurrent()
      ? isRetryableFailure(failure)
        ? { kind: 'retryable' }
        : { kind: 'dead' }
      : { kind: 'superseded' }
  }
  let next: SettingsFlow
  try {
    next = parseOryActivationFlow('settings', payload) as SettingsFlow
  } catch {
    return { kind: 'dead' }
  }
  if (!next.id) return { kind: 'dead' }
  if (settingsFlowIdentity(next) !== binding.identityId) return { kind: 'session-changed' }
  try {
    projectOryActivationFlow('settings', next, getOryConfig().sdkUrl)
  } catch {
    return { kind: 'dead' }
  }
  if (!isCurrent()) return { kind: 'superseded' }

  let after: Awaited<ReturnType<typeof readOrySession>>
  try {
    after = await readOrySession(await createUncachedOryClient())
  } catch (failure) {
    return isCurrent()
      ? isRetryableFailure(failure)
        ? { kind: 'retryable' }
        : { kind: 'dead' }
      : { kind: 'superseded' }
  }
  if (!isCurrent()) return { kind: 'superseded' }
  if (!after) return { kind: 'dead' }
  if (
    compareOryActivationSession(binding, after) !== 'match' ||
    !isOryRecoverySession(after, binding.identityId)
  ) {
    return { kind: 'session-changed' }
  }
  return { kind: 'restart', flowId: next.id }
}

export async function writeOryPassword(input: OryPasswordWrite): Promise<OryPasswordOutcome> {
  const { client, flowId, csrfToken, fields, binding, isCurrent, reconcileFirst } = input
  const current = await readOrySession(await createUncachedOryClient())
  if (!current) return { kind: 'dead', unconfirmed: reconcileFirst }
  if (compareOryActivationSession(binding, current) !== 'match') return { kind: 'session-changed' }
  if (reconcileFirst) {
    const latest = await readSettingsFlow(client, flowId).catch(() => null)
    if (!latest) return { kind: 'unconfirmed' }
    if (latest.state === 'success') return { kind: 'saved-earlier' }
  }
  if (!isCurrent()) return { kind: 'superseded' }
  const body = buildOryPasswordBody(fields, csrfToken)
  try {
    const response = await client.updateSettingsFlowRaw({
      flow: flowId,
      updateSettingsFlowBody: body,
    })
    const updated = parseOryActivationFlow('settings', await response.raw.json()) as SettingsFlow
    if (!isCurrent()) return { kind: 'superseded' }
    return updated.state === 'success'
      ? { kind: 'saved' }
      : { kind: 'flow', flow: updated, unconfirmed: false }
  } catch (failure) {
    return reconcileFailedWrite(input, failure)
  }
}

async function reconcileFailedWrite(
  input: OryPasswordWrite,
  failure: unknown
): Promise<OryPasswordOutcome> {
  const { client, flowId, binding, isCurrent } = input
  const status = oryResponseStatus(failure)
  if (status === 400) {
    try {
      const rejected = parseOryActivationFlow('settings', await oryResponseBody(failure))
      return { kind: 'flow', flow: rejected as SettingsFlow, unconfirmed: false }
    } catch {
      // An unusable body cannot be rendered as Kratos validation feedback.
    }
  }
  let session: Awaited<ReturnType<typeof readOrySession>>
  try {
    session = await readOrySession(await createUncachedOryClient())
  } catch {
    return { kind: 'unconfirmed' }
  }
  if (session && compareOryActivationSession(binding, session) !== 'match')
    return { kind: 'session-changed' }
  if (status === 403 && session && (await isCsrfViolation(failure))) {
    const replacement = await createOrySettingsReplacement(client, binding, isCurrent)
    if (replacement.kind === 'retryable') return { kind: 'replacement-retryable' }
    return replacement
  }
  // An unprivileged or ended session, or an expired flow: re-reading cannot recover.
  if (status === 401 || status === 403 || status === 410) return { kind: 'dead' }
  try {
    const latest = await readSettingsFlow(client, flowId)
    return latest.state === 'success'
      ? { kind: 'saved' }
      : { kind: 'flow', flow: latest, unconfirmed: true }
  } catch {
    return { kind: 'unconfirmed' }
  }
}
