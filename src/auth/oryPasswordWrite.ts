// One password write on a recovery session, and what can honestly be said about it afterwards.
import type { FrontendApi, SettingsFlow } from '@ory/client-fetch'
import {
  buildOryPasswordBody,
  compareOryActivationSession,
  createUncachedOryClient,
  type OryActivationBinding,
  parseOryActivationFlow,
  settingsFlowIdentity,
} from './oryActivation'
import { readOrySession } from './oryActivationSession'
import type { OryFormFieldValue } from './oryForm'
import { oryResponseBody, oryResponseStatus } from './oryResponse'

export type OryPasswordOutcome =
  | { kind: 'saved' }
  /** An earlier write had landed; the value just entered was not sent. */
  | { kind: 'saved-earlier' }
  | { kind: 'flow'; flow: SettingsFlow; unconfirmed: boolean }
  /** No write can come from this form again; an earlier one may still be unconfirmed. */
  | { kind: 'dead'; unconfirmed?: boolean }
  /** The CSRF cookie rotated: only a new settings flow can take a write. */
  | { kind: 'restart'; flowId: string }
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
  { client, flowId, binding }: OryPasswordWrite,
  failure: unknown
): Promise<OryPasswordOutcome> {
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
    try {
      const response = await client.createBrowserSettingsFlowRaw({})
      const next = parseOryActivationFlow('settings', await response.raw.json()) as SettingsFlow
      return settingsFlowIdentity(next) === binding.identityId
        ? { kind: 'restart', flowId: next.id }
        : { kind: 'session-changed' }
    } catch {
      return { kind: 'dead' }
    }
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
