import type {
  LoginFlow,
  RegistrationFlow,
  UiNode,
  UiText,
  UpdateLoginFlowBody,
  UpdateRegistrationFlowBody,
} from '@ory/client-fetch'
import { LoginFlowFromJSON, RegistrationFlowFromJSON } from '@ory/client-fetch'

/** Said when an unconfirmed write turns out to have landed, so the retyped value was never sent. */
export const ORY_EARLIER_PASSWORD_SAVED =
  'The password from your earlier attempt was saved. The one you just entered was not applied.'

export type OryFlowMode = 'login' | 'registration'
export type OryBrowserOperation = OryFlowMode | 'recovery' | 'settings'

export interface OryFormFieldValue {
  name: string
  value: string | number | boolean
  disabled?: boolean
  required?: boolean
}

export interface OryFlowNode {
  type: 'input' | 'text'
  /** Stable across validation responses, so typed values survive a re-render. */
  key: string
  group: string
  name?: string
  inputType?: string
  label?: string
  required?: boolean
  disabled?: boolean
  autocomplete?: string
  maxlength?: number
  pattern?: string
  text?: string
  /** Server value for a non-secret control, such as the email of a rejected attempt. */
  defaultValue?: string
  defaultChecked?: boolean
  messages: string[]
}

export interface OryFormView {
  nodes: OryFlowNode[]
  /** Form-level Kratos messages (`ui.messages`), such as wrong credentials. */
  messages: string[]
  submitLabel: string
  hasUnsupportedMethods: boolean
  /** The password method has every control it needs on this screen. */
  canSubmit: boolean
  /** Set on each validation response, so an identical rejection still moves focus. */
  revision?: number
}

export interface OryFlowView extends OryFormView {
  id: string
  mode: OryFlowMode
  expiresAt: number
}

/** A form problem whose message is safe to show to the user. */
export class OryFormError extends Error {
  /** The control the message is about, when it is about one. */
  readonly field: 'code' | 'password' | undefined

  constructor(message: string, field?: 'code' | 'password') {
    super(message)
    this.field = field
  }
}

type BrowserFlow = LoginFlow | RegistrationFlow
type InputNodeAttributes = Extract<UiNode['attributes'], { node_type: 'input' }>

export function parseOryFlow(mode: OryFlowMode, payload: unknown): BrowserFlow {
  if (typeof payload !== 'object' || payload === null || !('ui' in payload)) {
    throw new Error('The Ory browser flow response is invalid.')
  }
  const ui = payload.ui
  if (typeof ui !== 'object' || ui === null || !('nodes' in ui) || !Array.isArray(ui.nodes)) {
    throw new Error('The Ory browser flow response is invalid.')
  }
  const nodes = ui.nodes.map((node: unknown) => {
    if (typeof node !== 'object' || node === null || !('messages' in node)) {
      throw new Error('The Ory browser flow response is invalid.')
    }
    return node.messages === null ? { ...node, messages: [] } : node
  })
  const normalized = { ...payload, ui: { ...ui, nodes } }
  return mode === 'login' ? LoginFlowFromJSON(normalized) : RegistrationFlowFromJSON(normalized)
}

function isInputAttributes(attributes: UiNode['attributes']): attributes is InputNodeAttributes {
  return (
    attributes.node_type === 'input' &&
    'name' in attributes &&
    typeof attributes.name === 'string' &&
    'type' in attributes &&
    typeof attributes.type === 'string'
  )
}

function inputValue(node: UiNode): string | undefined {
  if (node.type !== 'input' || !isInputAttributes(node.attributes)) return undefined
  const value: unknown = node.attributes.value
  return typeof value === 'string' ? value : undefined
}

function uiText(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (typeof value !== 'object' || value === null || !('text' in value)) return undefined
  return typeof value.text === 'string' ? value.text : undefined
}

interface SensitiveValues {
  /** Removed wherever they appear. */
  secrets: string[]
  /** Traits and identifiers, removed only as whole tokens so short ones cannot corrupt words. */
  identifiers: string[]
}

const MIN_IDENTIFIER_LENGTH = 4

function redactMessage(text: string, { secrets, identifiers }: SensitiveValues): string {
  const withoutSecrets = secrets.reduce(
    (message, value) => message.split(value).join('[redacted]'),
    text
  )
  return identifiers.reduce((message, value) => {
    if (value.length < MIN_IDENTIFIER_LENGTH) return message
    const literal = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const token = new RegExp(`(?<![\\p{L}\\p{N}_])${literal}(?![\\p{L}\\p{N}_])`, 'gu')
    return message.replace(token, '[redacted]')
  }, withoutSecrets)
}

function initialValue(
  attributes: InputNodeAttributes
): Pick<OryFlowNode, 'defaultValue' | 'defaultChecked'> {
  const value: unknown = attributes.value
  if (attributes.type === 'password') return {}
  if (attributes.type === 'checkbox') return value === true ? { defaultChecked: true } : {}
  if (typeof value === 'number') return { defaultValue: String(value) }
  return typeof value === 'string' && value ? { defaultValue: value } : {}
}

function redactedTexts(messages: UiText[] | undefined, sensitive: SensitiveValues): string[] {
  return (Array.isArray(messages) ? messages : [])
    .filter((message) => typeof message.text === 'string')
    .map((message) => redactMessage(message.text, sensitive))
}

export function redactOryText(text: string, secrets: string[], identifiers: string[] = []): string {
  return redactMessage(text, { secrets, identifiers })
}

export function redactOryMessages(
  messages: UiText[] | undefined,
  secrets: string[],
  identifiers: string[] = []
): string[] {
  return redactedTexts(messages, { secrets, identifiers })
}

export function isSafeOryFlowAction(
  action: string,
  mode: OryBrowserOperation,
  flowId: string,
  sdkBase: string,
  allowFlowTransition = false
): boolean {
  try {
    const base = new URL(sdkBase)
    const url = new URL(action, base)
    const basePath = base.pathname.replace(/\/+$/, '')
    const expectedPath = `${basePath}/self-service/${mode}`
    return (
      url.origin === base.origin &&
      url.pathname === expectedPath &&
      (allowFlowTransition
        ? Boolean(url.searchParams.get('flow'))
        : url.searchParams.get('flow') === flowId) &&
      url.username === '' &&
      url.password === ''
    )
  } catch {
    return false
  }
}

export function extractOryCsrfToken(flow: { ui: { nodes: UiNode[] } }): string {
  const csrfNode = flow.ui.nodes.find((node) => {
    return (
      node.type === 'input' &&
      isInputAttributes(node.attributes) &&
      node.attributes.name === 'csrf_token'
    )
  })
  const token = csrfNode ? inputValue(csrfNode) : undefined
  if (!token) throw new Error('The Ory flow did not include a browser CSRF token.')
  return token
}

export function projectOryFlow(mode: OryFlowMode, flow: BrowserFlow, sdkBase: string): OryFlowView {
  if (flow.type !== 'browser') throw new Error('The Ory flow is not a browser flow.')
  if (!isSafeOryFlowAction(flow.ui.action, mode, flow.id, sdkBase)) {
    throw new Error('The Ory flow action is not trusted for this browser flow.')
  }

  const sensitive: SensitiveValues = { secrets: [], identifiers: [] }
  for (const node of flow.ui.nodes) {
    if (node.type !== 'input' || !isInputAttributes(node.attributes)) continue
    const name = node.attributes.name
    const value = inputValue(node)
    if (!value) continue
    if (name === 'csrf_token' || name === 'password') sensitive.secrets.push(value)
    else if (name === 'identifier' || name.startsWith('traits.')) sensitive.identifiers.push(value)
  }

  let submitLabel = mode === 'login' ? 'Sign in' : 'Create account'
  let hasUnsupportedMethods = false
  let hasPasswordSubmit = false
  const nodes: OryFlowNode[] = []
  const usedKeys = new Map<string, number>()
  const nodeKey = (base: string): string => {
    const seen = usedKeys.get(base) ?? 0
    usedKeys.set(base, seen + 1)
    return seen === 0 ? base : `${base}:${seen}`
  }

  for (const node of flow.ui.nodes) {
    const messages = redactedTexts(node.messages, sensitive)

    if (
      node.type === 'text' &&
      'text' in node.attributes &&
      uiText(node.attributes.text) !== undefined
    ) {
      nodes.push({
        type: 'text',
        key: nodeKey(`${node.group}:text`),
        group: node.group,
        text: redactMessage(uiText(node.attributes.text) ?? '', sensitive),
        messages,
      })
      continue
    }

    if (node.type !== 'input' || !isInputAttributes(node.attributes)) continue
    const attributes = node.attributes
    if (attributes.type === 'hidden') continue
    if (attributes.type === 'submit') {
      if (attributes.name === 'method' && attributes.value === 'password') {
        const label = node.meta.label?.text
        if (typeof label === 'string' && label.trim()) submitLabel = label
        hasPasswordSubmit = attributes.disabled !== true
      } else {
        hasUnsupportedMethods = true
      }
      continue
    }
    if (
      attributes.name === 'method' ||
      attributes.name === 'provider' ||
      attributes.type === 'button'
    ) {
      hasUnsupportedMethods = true
      continue
    }

    nodes.push({
      type: 'input',
      key: nodeKey(`${node.group}:${attributes.name}`),
      group: node.group,
      name: attributes.name,
      inputType: attributes.type,
      disabled: attributes.disabled,
      ...(attributes.required !== undefined ? { required: attributes.required } : {}),
      ...(node.meta.label?.text ? { label: node.meta.label.text } : {}),
      ...(attributes.autocomplete ? { autocomplete: attributes.autocomplete } : {}),
      ...(attributes.maxlength !== undefined ? { maxlength: attributes.maxlength } : {}),
      ...(attributes.pattern ? { pattern: attributes.pattern } : {}),
      ...initialValue(attributes),
      messages,
    })
  }

  return {
    id: flow.id,
    mode,
    expiresAt: new Date(flow.expires_at).getTime(),
    nodes,
    messages: redactedTexts(flow.ui.messages, sensitive),
    submitLabel,
    hasUnsupportedMethods,
    canSubmit: hasPasswordSubmit && hasCredentialInputs(mode, nodes),
  }
}

function hasCredentialInputs(mode: OryFlowMode, nodes: OryFlowNode[]): boolean {
  const names = nodes.flatMap((node) => (node.name && !node.disabled ? [node.name] : []))
  const hasIdentity =
    mode === 'login'
      ? names.includes('identifier')
      : names.some((name) => name.startsWith('traits.'))
  return hasIdentity && names.includes('password')
}

function addTrait(root: Record<string, unknown>, path: string, value: unknown): void {
  const segments = path.split('.')
  if (segments.length < 2 || segments[0] !== 'traits' || segments.some((part) => !part)) {
    throw new OryFormError('The Ory registration flow included an invalid trait path.')
  }
  const keys = segments.slice(1)
  if (keys.some((key) => key === '__proto__' || key === 'prototype' || key === 'constructor')) {
    throw new OryFormError('The Ory registration flow included an unsupported trait path.')
  }

  let current = root
  for (const [index, key] of keys.entries()) {
    const isLeaf = index === keys.length - 1
    const existing = current[key]
    if (isLeaf) {
      if (existing !== undefined && typeof existing === 'object' && existing !== null) {
        throw new OryFormError('The Ory registration flow included conflicting trait paths.')
      }
      current[key] = value
      continue
    }

    if (existing !== undefined && (typeof existing !== 'object' || existing === null)) {
      throw new OryFormError('The Ory registration flow included conflicting trait paths.')
    }
    if (existing === undefined) current[key] = {}
    current = current[key] as Record<string, unknown>
  }
}

function fieldValues(fields: OryFormFieldValue[]): Map<string, OryFormFieldValue['value']> {
  const values = new Map<string, OryFormFieldValue['value']>()
  for (const field of fields) {
    if (!field.name || field.disabled || field.name === 'csrf_token' || field.name === 'method')
      continue
    values.set(field.name, field.value)
  }
  return values
}

export function buildOryUpdateBody(
  mode: 'login',
  fields: OryFormFieldValue[],
  csrfToken: string,
  method: string
): UpdateLoginFlowBody
export function buildOryUpdateBody(
  mode: 'registration',
  fields: OryFormFieldValue[],
  csrfToken: string,
  method: string
): UpdateRegistrationFlowBody
export function buildOryUpdateBody(
  mode: OryFlowMode,
  fields: OryFormFieldValue[],
  csrfToken: string,
  method: string
): UpdateLoginFlowBody | UpdateRegistrationFlowBody {
  if (method !== 'password')
    throw new OryFormError('The Ory password method is required for this form.')
  if (!csrfToken) throw new OryFormError('The Ory browser CSRF token is missing.')
  const values = fieldValues(fields)

  if (mode === 'login') {
    const password = values.get('password')
    if (typeof password !== 'string' || !password)
      throw new OryFormError('Enter a password to continue.')
    const identifier = values.get('identifier')
    if (typeof identifier !== 'string' || !identifier)
      throw new OryFormError('Enter your email address to continue.')
    return { method: 'password', identifier, password, csrf_token: csrfToken }
  }

  const traitNames = [...values.keys()].filter((name) => name.startsWith('traits.'))
  if (traitNames.length === 0) {
    throw new OryFormError(
      'The Ory registration flow did not provide any supported identity fields.'
    )
  }
  // A blank optional trait is absent, not an empty string the schema would have to accept.
  const omitted = new Set(
    fields.filter((field) => field.value === '' && !field.required).map((field) => field.name)
  )
  const traits: Record<string, unknown> = {}
  for (const name of traitNames) {
    if (!omitted.has(name)) addTrait(traits, name, values.get(name))
  }
  const password = values.get('password')
  if (typeof password !== 'string' || !password)
    throw new OryFormError('Enter a password to continue.')
  return { method: 'password', traits, password, csrf_token: csrfToken }
}
