import { HttpResponse, http } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { reconcileOryRecovery } from '@/auth/oryActivationSession'
import { server } from '@/test/setup'
import {
  bindOryActivationSession,
  buildOryPasswordBody,
  buildOryRecoveryCodeBody,
  compareOryActivationSession,
  parseOryActivationFlow,
  projectOryActivationFlow,
  recoveryRedirectFlowId,
  settingsTransitionFlowId,
} from '../oryActivation'
import { OryFormError } from '../oryForm'

const SDK_BASE = 'https://identity.example.test/kratos'
const APP_ORIGIN = 'https://app.example.test'
const TEST_SDK_URL = 'https://kratos.example.test'

afterEach(() => {
  server.resetHandlers()
  vi.unstubAllEnvs()
})

const recoveryFlow = {
  id: 'recovery-flow-1',
  type: 'browser',
  expires_at: '2026-12-24T09:00:00.000Z',
  issued_at: '2026-12-24T08:00:00.000Z',
  request_url: `${SDK_BASE}/admin/recovery/code`,
  active: 'code',
  state: 'sent_email',
  ui: {
    action: `${SDK_BASE}/self-service/recovery?flow=recovery-flow-1`,
    method: 'POST',
    nodes: [
      {
        type: 'input',
        group: 'code',
        attributes: {
          name: 'code',
          type: 'text',
          required: true,
          pattern: '[0-9]+',
          disabled: false,
          maxlength: 6,
          node_type: 'input',
        },
        messages: [],
        meta: { label: { id: 1070010, text: 'Recovery code', type: 'info' } },
      },
      {
        type: 'input',
        group: 'code',
        attributes: {
          name: 'method',
          type: 'submit',
          value: 'code',
          disabled: false,
          node_type: 'input',
        },
        messages: [],
        meta: { label: { id: 1070009, text: 'Continue', type: 'info' } },
      },
    ],
  },
}

const settingsFlow = {
  id: 'settings-flow-1',
  type: 'browser',
  expires_at: '2026-12-24T09:00:00.000Z',
  issued_at: '2026-12-24T08:00:00.000Z',
  request_url: `${SDK_BASE}/self-service/recovery?flow=recovery-flow-1&token=synthetic-link-secret`,
  state: 'show_form',
  identity: { id: 'identity-1', traits: { email: 'person@example.test' } },
  ui: {
    action: `${SDK_BASE}/self-service/settings?flow=settings-flow-1`,
    method: 'POST',
    messages: [{ id: 1060001, text: 'Recovered with synthetic-link-secret', type: 'success' }],
    nodes: [
      {
        type: 'input',
        group: 'default',
        attributes: {
          name: 'csrf_token',
          type: 'hidden',
          value: 'settings-csrf',
          required: true,
          disabled: false,
          node_type: 'input',
        },
        messages: [],
        meta: {},
      },
      {
        type: 'input',
        group: 'profile',
        attributes: {
          name: 'traits.email',
          type: 'email',
          value: 'person@example.test',
          required: true,
          disabled: false,
          node_type: 'input',
        },
        messages: [],
        meta: { label: { id: 1070002, text: 'E-Mail', type: 'info' } },
      },
      {
        type: 'input',
        group: 'profile',
        attributes: {
          name: 'method',
          type: 'submit',
          value: 'profile',
          disabled: false,
          node_type: 'input',
        },
        messages: [],
        meta: { label: { id: 1070003, text: 'Save', type: 'info' } },
      },
      {
        type: 'input',
        group: 'password',
        attributes: {
          name: 'password',
          type: 'password',
          required: true,
          autocomplete: 'new-password',
          disabled: false,
          node_type: 'input',
        },
        messages: [],
        meta: { label: { id: 1070001, text: 'Password', type: 'info' } },
      },
      {
        type: 'input',
        group: 'password',
        attributes: {
          name: 'method',
          type: 'submit',
          value: 'password',
          disabled: false,
          node_type: 'input',
        },
        messages: [],
        meta: { label: { id: 1070003, text: 'Save', type: 'info' } },
      },
    ],
  },
}

function session(id: string, identityId = 'identity-1') {
  return {
    id,
    active: true,
    identity: { id: identityId },
    authentication_methods: [{ method: 'code_recovery', aal: 'aal1' }],
  }
}

describe('Ory invitation activation projection', () => {
  it('projects only the observed recovery code controls', () => {
    const flow = parseOryActivationFlow('recovery', recoveryFlow)
    const projected = projectOryActivationFlow('recovery', flow, SDK_BASE)

    expect(projected.form.nodes.map((node) => node.name)).toEqual(['code'])
    expect(projected.form.canSubmit).toBe(true)
    expect(projected.csrfToken).toBe('')
  })

  it('projects only password controls, redacts request tokens and accepts changed success action ids', () => {
    const flow = parseOryActivationFlow('settings', settingsFlow)
    const projected = projectOryActivationFlow('settings', flow, SDK_BASE)

    expect(projected.form.nodes.map((node) => node.name)).toEqual(['password'])
    expect(projected.form.canSubmit).toBe(true)
    expect(JSON.stringify(projected)).not.toContain('synthetic-link-secret')
    expect(JSON.stringify(projected)).not.toContain('person@example.test')

    const success = {
      ...settingsFlow,
      state: 'success',
      ui: { ...settingsFlow.ui, action: `${SDK_BASE}/self-service/settings?flow=next-flow-id` },
    }
    expect(() =>
      projectOryActivationFlow('settings', parseOryActivationFlow('settings', success), SDK_BASE)
    ).not.toThrow()
  })

  it('rejects foreign actions and malformed flow payloads', () => {
    const foreign = {
      ...recoveryFlow,
      ui: {
        ...recoveryFlow.ui,
        action: 'https://attacker.example/self-service/recovery?flow=recovery-flow-1',
      },
    }
    expect(() =>
      projectOryActivationFlow('recovery', parseOryActivationFlow('recovery', foreign), SDK_BASE)
    ).toThrow(/not trusted/)
    expect(() => parseOryActivationFlow('recovery', { ui: { nodes: null } })).toThrow(OryFormError)
    expect(() => parseOryActivationFlow('recovery', { ui: { nodes: null } })).toThrow(/invalid/)
  })

  it('builds operation-specific bodies without email or extra fields', () => {
    expect(buildOryRecoveryCodeBody([{ name: 'code', value: '123456' }], 'csrf')).toEqual({
      method: 'code',
      code: '123456',
      csrf_token: 'csrf',
    })
    expect(buildOryPasswordBody([{ name: 'password', value: 'new-secret' }], 'csrf')).toEqual({
      method: 'password',
      password: 'new-secret',
      csrf_token: 'csrf',
    })
    expect(() =>
      buildOryRecoveryCodeBody([{ name: 'email', value: 'person@example.test' }], 'csrf')
    ).toThrow(/recovery code/)
    expect(() => buildOryRecoveryCodeBody([{ name: 'code', value: '   ' }], 'csrf')).toThrow(
      OryFormError
    )
    expect(() => buildOryPasswordBody([], 'csrf')).toThrow(OryFormError)
    expect(() => buildOryPasswordBody([{ name: 'password', value: 'new-secret' }], '')).toThrow(
      OryFormError
    )
    expect(buildOryRecoveryCodeBody([{ name: 'code', value: '123456' }], '')).toEqual({
      method: 'code',
      code: '123456',
    })
  })

  it('binds to both session and identity ids, including same-identity replacement', () => {
    const binding = bindOryActivationSession(session('session-a'), 'identity-1', 'org-a', 7)
    expect(binding).not.toBeNull()
    expect(compareOryActivationSession(binding, session('session-a'))).toBe('match')
    expect(compareOryActivationSession(binding, session('session-b'))).toBe('replacement')
    expect(compareOryActivationSession(binding, session('session-b', 'identity-2'))).toBe(
      'replacement'
    )
    expect(compareOryActivationSession(null, session('session-a'))).toBe('missing-binding')
    expect(compareOryActivationSession(binding, null)).toBe('signed-out')
  })

  it('projects safe fallbacks for malformed, unsupported and link-only flow nodes', () => {
    const payload = structuredClone(recoveryFlow)
    payload.active = 'link'
    payload.request_url = 'not a URL'
    payload.ui.nodes = [
      {
        type: 'text',
        group: 'default',
        attributes: { text: 'Invite synthetic-link-secret' },
        messages: null,
        meta: {},
      },
      {
        type: 'input',
        group: 'default',
        attributes: { name: 'method', type: 'submit', value: 'code', disabled: true },
        messages: null,
        meta: {},
      },
      {
        type: 'input',
        group: 'default',
        attributes: { name: 'password', type: 'password' },
        messages: null,
        meta: {},
      },
      {
        type: 'input',
        group: 'default',
        attributes: { name: 'code', type: 'text', value: 'synthetic-link-secret' },
        messages: null,
        meta: {},
      },
      {
        type: 'input',
        group: 'default',
        attributes: { name: 'method', type: 'submit', value: 'password' },
        messages: null,
        meta: {},
      },
    ] as never
    payload.ui.messages = []
    const projected = projectOryActivationFlow(
      'recovery',
      parseOryActivationFlow('recovery', payload),
      SDK_BASE
    )
    expect(projected.form.canSubmit).toBe(false)
    expect(projected.form.messages).toEqual([
      'This invitation link could not be used. Ask the operator for a new invitation.',
    ])
    expect(JSON.stringify(projected)).not.toContain('synthetic-link-secret')

    const noCsrf = structuredClone(settingsFlow)
    noCsrf.ui.nodes = noCsrf.ui.nodes.filter((node) => node.attributes.name !== 'csrf_token')
    expect(() =>
      projectOryActivationFlow('settings', parseOryActivationFlow('settings', noCsrf), SDK_BASE)
    ).toThrow(/CSRF token/)
    expect(() =>
      projectOryActivationFlow('settings', parseOryActivationFlow('settings', noCsrf), SDK_BASE)
    ).toThrow(OryFormError)
    expect(() => parseOryActivationFlow('settings', { ui: { nodes: [null] } })).toThrow(
      OryFormError
    )
    expect(() => parseOryActivationFlow('settings', { ui: { nodes: [null] } })).toThrow(/invalid/)
    expect(() => parseOryActivationFlow('settings', [])).toThrow(/invalid/)
  })

  it('accepts only observed same-origin continuation transitions', () => {
    const flow = parseOryActivationFlow('recovery', {
      ...recoveryFlow,
      continue_with: [
        {
          action: 'show_settings_ui',
          flow: { id: 'foreign', url: 'https://outside.example/settings?flow=bad' },
        },
        {
          action: 'show_settings_ui',
          flow: { id: 'next', url: `${APP_ORIGIN}/settings?flow=next` },
        },
      ],
    }) as import('@ory/client-fetch').RecoveryFlow
    expect(settingsTransitionFlowId(flow, APP_ORIGIN)).toBe('next')
    expect(
      settingsTransitionFlowId(
        parseOryActivationFlow(
          'recovery',
          recoveryFlow
        ) as import('@ory/client-fetch').RecoveryFlow,
        APP_ORIGIN
      )
    ).toBeNull()
    expect(recoveryRedirectFlowId({ redirect_browser_to: 'not a URL' }, APP_ORIGIN)).toBeNull()
    expect(
      recoveryRedirectFlowId({ redirect_browser_to: `${APP_ORIGIN}/settings` }, APP_ORIGIN)
    ).toBeNull()
  })

  it('reconciles an ambiguous code response and creates a fresh settings flow only when needed', async () => {
    vi.stubEnv('VITE_AUTH_PROVIDER', 'ory')
    vi.stubEnv('VITE_ORY_HOSTED_UI', 'false')
    vi.stubEnv('VITE_ORY_SDK_URL', TEST_SDK_URL)
    server.use(
      http.get(`${TEST_SDK_URL}/self-service/recovery/flows`, () =>
        HttpResponse.json({
          ...recoveryFlow,
          state: 'passed_challenge',
          continue_with: [
            {
              action: 'show_settings_ui',
              flow: { id: 'next', url: `${window.location.origin}/settings?flow=next` },
            },
          ],
        })
      ),
      http.get(`${TEST_SDK_URL}/sessions/whoami`, () =>
        HttpResponse.json({
          ...session('session-a'),
          identity: { id: 'identity-1', traits: { email: 'person@example.test' } },
        })
      )
    )
    await expect(reconcileOryRecovery('recovery-flow-1', null)).resolves.toEqual({
      kind: 'settings',
      flowId: 'next',
    })

    let created = 0
    server.use(
      http.get(`${TEST_SDK_URL}/self-service/recovery/flows`, () =>
        HttpResponse.json({ ...recoveryFlow, state: 'passed_challenge', continue_with: [] })
      ),
      http.get(`${TEST_SDK_URL}/self-service/settings/browser`, () => {
        created += 1
        return HttpResponse.json({
          ...settingsFlow,
          id: 'created-settings',
          ui: {
            ...settingsFlow.ui,
            action: `${TEST_SDK_URL}/self-service/settings?flow=created-settings`,
          },
        })
      })
    )
    await expect(reconcileOryRecovery('recovery-flow-1', null)).resolves.toEqual({
      kind: 'settings',
      flowId: 'created-settings',
    })
    expect(created).toBe(1)
  })
})
