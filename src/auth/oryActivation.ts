import {
  Configuration,
  FrontendApi,
  type RecoveryFlow,
  RecoveryFlowFromJSON,
  type Session,
  type SettingsFlow,
  SettingsFlowFromJSON,
  type UiNode,
  type UiText,
  type UpdateRecoveryFlowBody,
  type UpdateSettingsFlowBody,
} from '@ory/client-fetch'
import { getOryConfig } from './oryConfig'
import {
  isSafeOryFlowAction,
  type OryFlowNode,
  OryFormError,
  type OryFormFieldValue,
  type OryFormView,
  redactOryMessages,
  redactOryText,
} from './oryForm'

export type OryActivationOperation = 'recovery' | 'settings'
export type OryActivationFlow = RecoveryFlow | SettingsFlow
export type OryRecoverySubmitResult =
  | { kind: 'superseded' }
  | { kind: 'settings'; flowId: string }
  | { kind: 'flow'; flow: RecoveryFlow; message?: string }
  /** Kratos will never accept a code on this flow. */
  | { kind: 'dead'; message: string }
  | { kind: 'error'; message: string; field?: 'code' | 'password' | undefined }

export interface OryActivationProjection {
  id: string
  expiresAt: number
  state: string
  identityId: string | null
  csrfToken: string
  form: OryFormView
}

export interface OryActivationBinding {
  sessionId: string
  identityId: string
  organizationId: string | null
  generation: number
  selectionValid: boolean
}
export async function createUncachedOryClient(): Promise<FrontendApi> {
  const config = getOryConfig()
  return new FrontendApi(
    new Configuration({
      basePath: config.sdkUrl,
      credentials: 'include',
      headers: { Accept: 'application/json' },
      fetchApi: (input, init) => fetch(input, { ...init, cache: 'no-store' }),
    })
  )
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizePayload(payload: unknown): Record<string, unknown> {
  if (!isRecord(payload) || !isRecord(payload.ui) || !Array.isArray(payload.ui.nodes)) {
    throw new OryFormError('The Ory activation flow response is invalid.')
  }
  const ui = payload.ui
  const nodes = (ui.nodes as unknown[]).map((node) => {
    if (!isRecord(node)) throw new OryFormError('The Ory activation flow response is invalid.')
    return node.messages === null ? { ...node, messages: [] } : node
  })
  return { ...payload, ui: { ...ui, nodes } }
}

export function parseOryActivationFlow(
  operation: OryActivationOperation,
  payload: unknown
): OryActivationFlow {
  const normalized = normalizePayload(payload)
  return operation === 'recovery'
    ? RecoveryFlowFromJSON(normalized)
    : SettingsFlowFromJSON(normalized)
}

function nodeText(node: UiNode): string | undefined {
  if (node.type !== 'text' || !('text' in node.attributes)) return undefined
  const text: unknown = node.attributes.text
  if (typeof text === 'string') return text
  if (isRecord(text) && typeof text.text === 'string') return text.text
  return undefined
}

function inputAttributes(node: UiNode): Record<string, unknown> | null {
  if (node.type !== 'input' || !isRecord(node.attributes)) return null
  return node.attributes
}

function inputName(attributes: Record<string, unknown>): string | null {
  return typeof attributes.name === 'string' ? attributes.name : null
}

function inputType(attributes: Record<string, unknown>): string | null {
  return typeof attributes.type === 'string' ? attributes.type : null
}

function messageText(value: unknown): UiText[] | undefined {
  return Array.isArray(value) ? (value as UiText[]) : undefined
}

function safeFlowAction(
  operation: OryActivationOperation,
  flow: OryActivationFlow,
  sdkBase: string
): boolean {
  return isSafeOryFlowAction(flow.ui.action, operation, flow.id, sdkBase, true)
}

function csrfValue(nodes: UiNode[], required: boolean): string {
  const node = nodes.find((candidate) => {
    const attributes = inputAttributes(candidate)
    return attributes !== null && inputName(attributes) === 'csrf_token'
  })
  const value = node ? inputAttributes(node)?.value : undefined
  if (typeof value !== 'string' || value.length === 0) {
    if (required)
      throw new OryFormError('The Ory activation flow did not include a browser CSRF token.')
    return ''
  }
  return value
}

function flowSecrets(flow: OryActivationFlow, csrfToken: string): string[] {
  const values = [csrfToken]
  try {
    const request = new URL(flow.request_url)
    for (const key of ['token', 'code', 'recovery_token']) {
      const value = request.searchParams.get(key)
      if (value) values.push(value)
    }
  } catch {
    // The request URL is never rendered; an invalid value is rejected by the flow action check.
  }
  for (const node of flow.ui.nodes) {
    const attributes = inputAttributes(node)
    // A submit button's value is a method name such as "code", a word messages use.
    if (attributes?.type === 'submit' || attributes?.type === 'button') continue
    const value = attributes?.value
    if (typeof value === 'string') values.push(value)
  }
  // Recovery flows may carry no CSRF token, and splitting on '' redacts between every letter.
  return [...new Set(values.filter(Boolean))]
}

export function projectOryActivationFlow(
  operation: OryActivationOperation,
  flow: OryActivationFlow,
  sdkBase: string
): OryActivationProjection {
  if (flow.type !== 'browser' || !safeFlowAction(operation, flow, sdkBase)) {
    throw new OryFormError('The Ory activation flow action is not trusted.')
  }
  const csrfToken = csrfValue(flow.ui.nodes, operation === 'settings')
  const secrets = flowSecrets(flow, csrfToken)
  const settingsIdentity = operation === 'settings' && 'identity' in flow ? flow.identity : null
  const identityId = settingsIdentity?.id || null
  const traits = settingsIdentity?.traits as Record<string, unknown> | undefined
  const identifiers = typeof traits?.email === 'string' ? [traits.email] : []
  const nodes: OryFlowNode[] = []
  let canSubmit = false
  let submitLabel = operation === 'recovery' ? 'Continue' : 'Set password'

  for (const node of flow.ui.nodes) {
    const messages = redactOryMessages(messageText(node.messages), secrets, identifiers)
    const text = nodeText(node)
    if (text !== undefined) {
      nodes.push({
        type: 'text',
        key: `${node.group}:text`,
        group: node.group,
        text: redactOryText(text, secrets, identifiers),
        messages,
      })
      continue
    }

    const attributes = inputAttributes(node)
    if (!attributes) continue
    const name = inputName(attributes)
    const type = inputType(attributes)
    if (!name || !type) continue
    if (name === 'method' && type === 'submit') {
      const supported =
        operation === 'recovery' ? attributes.value === 'code' : attributes.value === 'password'
      if (supported && attributes.disabled !== true) {
        canSubmit = true
        const label = isRecord(node.meta) && isRecord(node.meta.label) ? node.meta.label.text : null
        // Kratos labels the password submit "Save", which does not say what it does here.
        if (operation === 'recovery' && typeof label === 'string' && label.trim())
          submitLabel = label
      }
      continue
    }

    const allowed =
      operation === 'recovery'
        ? name === 'code' && type === 'text' && flow.active === 'code'
        : name === 'password' && type === 'password'
    if (!allowed) continue

    nodes.push({
      type: 'input',
      key: `${node.group}:${name}`,
      group: node.group,
      name,
      inputType: type,
      required: attributes.required === true,
      disabled: attributes.disabled === true,
      ...(typeof attributes.autocomplete === 'string'
        ? { autocomplete: attributes.autocomplete }
        : {}),
      ...(typeof attributes.maxlength === 'number' ? { maxlength: attributes.maxlength } : {}),
      ...(typeof attributes.pattern === 'string' ? { pattern: attributes.pattern } : {}),
      label:
        isRecord(node.meta) && isRecord(node.meta.label) && typeof node.meta.label.text === 'string'
          ? node.meta.label.text
          : operation === 'recovery'
            ? 'Recovery code'
            : 'New password',
      // Codes and passwords are never projected from a server response into a control.
      messages,
    })
  }

  const messages = redactOryMessages(flow.ui.messages, secrets, identifiers)
  const safeMessages =
    operation === 'recovery' && flow.active !== 'code' && messages.length === 0
      ? ['This invitation link could not be used. Ask the operator for a new invitation.']
      : messages

  return {
    id: flow.id,
    expiresAt: flow.expires_at.getTime(),
    state: String(flow.state ?? ''),
    identityId,
    csrfToken,
    form: {
      nodes,
      messages: safeMessages,
      submitLabel,
      hasUnsupportedMethods: false,
      canSubmit: canSubmit && nodes.length > 0,
    },
  }
}

export function buildOryRecoveryCodeBody(
  fields: OryFormFieldValue[],
  csrfToken: string
): UpdateRecoveryFlowBody {
  const code = fields.find((field) => field.name === 'code' && !field.disabled)?.value
  if (typeof code !== 'string' || !code.trim()) {
    throw new OryFormError('Enter the recovery code from your invitation.', 'code')
  }
  return {
    method: 'code',
    code,
    ...(csrfToken ? { csrf_token: csrfToken } : {}),
  }
}

export function buildOryPasswordBody(
  fields: OryFormFieldValue[],
  csrfToken: string
): UpdateSettingsFlowBody {
  const password = fields.find((field) => field.name === 'password' && !field.disabled)?.value
  if (typeof password !== 'string' || !password)
    throw new OryFormError('Enter a new password to continue.', 'password')
  if (!csrfToken) throw new OryFormError('The Ory browser CSRF token is missing.')
  return { method: 'password', password, csrf_token: csrfToken }
}

export function isOryRecoverySession(session: Session, identityId: string | null): boolean {
  return (
    session.active === true &&
    Boolean(session.id) &&
    Boolean(session.identity?.id) &&
    session.identity?.id === identityId &&
    session.authentication_methods?.some(
      (method) => method.method === 'code_recovery' || method.method === 'link_recovery'
    ) === true
  )
}

export function activationSafeMessage(status: number | undefined): string {
  if (status === 401)
    return 'Your invitation session has ended. Ask the operator for a new invitation.'
  return status === 403 || status === 404 || status === 410
    ? 'This invitation is invalid, expired or already used. Ask the operator for a new invitation.'
    : 'We could not verify this invitation. Check your connection or ask the operator for help.'
}

export function activationFormFields(form: HTMLFormElement): OryFormFieldValue[] {
  return Array.from(form.elements).flatMap((element) => {
    if (!(element instanceof HTMLInputElement) || !element.name || element.disabled) return []
    return ['hidden', 'submit', 'checkbox'].includes(element.type)
      ? []
      : [{ name: element.name, value: element.value, disabled: element.disabled }]
  })
}

export function bindOryActivationSession(
  session: Session,
  identityId: string | null,
  organizationId: string | null,
  generation: number
): OryActivationBinding | null {
  if (!isOryRecoverySession(session, identityId)) return null
  const actualIdentityId = session.identity?.id
  if (!actualIdentityId) return null
  return {
    sessionId: session.id,
    identityId: actualIdentityId,
    organizationId,
    generation,
    selectionValid: true,
  }
}

export type OrySessionMatch = 'match' | 'replacement' | 'missing-binding' | 'signed-out'

export function compareOryActivationSession(
  binding: OryActivationBinding | null,
  session: Session | null
): OrySessionMatch {
  if (!binding) return 'missing-binding'
  if (session?.active !== true || !session.identity?.id) return 'signed-out'
  return session.id === binding.sessionId && session.identity.id === binding.identityId
    ? 'match'
    : 'replacement'
}

export function settingsFlowIdentity(flow: SettingsFlow): string | null {
  return typeof flow.identity?.id === 'string' && flow.identity.id ? flow.identity.id : null
}

export function recoveryRedirectFlowId(value: unknown, appOrigin: string): string | null {
  if (!isRecord(value) || typeof value.redirect_browser_to !== 'string') return null
  try {
    const redirect = new URL(value.redirect_browser_to)
    const flowId = redirect.searchParams.get('flow')
    return redirect.origin === appOrigin && redirect.pathname === '/settings' && flowId
      ? flowId
      : null
  } catch {
    return null
  }
}

export function settingsTransitionFlowId(flow: RecoveryFlow, appOrigin: string): string | null {
  for (const transition of flow.continue_with ?? []) {
    if (transition.action !== 'show_settings_ui' || !('flow' in transition)) continue
    const next = transition.flow
    if (
      typeof next !== 'object' ||
      next === null ||
      !('url' in next) ||
      typeof next.url !== 'string'
    )
      continue
    try {
      const url = new URL(next.url)
      const flowId = url.searchParams.get('flow')
      if (url.origin === appOrigin && url.pathname === '/settings' && flowId) return flowId
    } catch {}
  }
  return null
}
