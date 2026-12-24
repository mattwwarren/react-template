import { describe, expect, it } from 'vitest'
import observedFlows from '@/mocks/fixtures/ory.json'
import {
  buildOryUpdateBody,
  extractOryCsrfToken,
  OryFormError,
  parseOryFlow,
  projectOryFlow,
} from '../oryForm'

const SDK_BASE = 'https://kratos.example.test'

describe('Ory flow projection and form mapping', () => {
  it('projects an observed login flow without caching the CSRF value or returned controls', () => {
    const flow = parseOryFlow('login', observedFlows.login)
    const csrfToken = extractOryCsrfToken(flow)
    const projected = projectOryFlow('login', flow, SDK_BASE)
    const cached = JSON.stringify(projected)

    expect(csrfToken).toBe('redacted-login-csrf-token')
    expect(projected.nodes.map((node) => node.name)).toContain('identifier')
    expect(cached).not.toContain(csrfToken)
    expect(projected.nodes.every((node) => !('value' in node))).toBe(true)
  })

  it('maps only enabled password controls into the generated login body', () => {
    const body = buildOryUpdateBody(
      'login',
      [
        { name: 'identifier', value: 'person@example.test' },
        { name: 'password', value: 'synthetic-password' },
        { name: 'disabled-field', value: 'ignored', disabled: true },
      ],
      'synthetic-csrf',
      'password'
    )

    expect(body).toEqual({
      method: 'password',
      identifier: 'person@example.test',
      password: 'synthetic-password',
      csrf_token: 'synthetic-csrf',
    })
  })

  it('builds nested registration traits and rejects prototype or conflicting paths', () => {
    const body = buildOryUpdateBody(
      'registration',
      [
        { name: 'password', value: 'synthetic-registration-password' },
        { name: 'traits.email', value: 'person@example.test' },
        { name: 'traits.profile.nickname', value: 'Pat' },
      ],
      'synthetic-registration-csrf',
      'password'
    )

    expect(body).toEqual({
      method: 'password',
      traits: { email: 'person@example.test', profile: { nickname: 'Pat' } },
      password: 'synthetic-registration-password',
      csrf_token: 'synthetic-registration-csrf',
    })
    expect(() =>
      buildOryUpdateBody(
        'registration',
        [{ name: 'traits.__proto__.email', value: 'person@example.test' }],
        'synthetic-csrf',
        'password'
      )
    ).toThrow(/unsupported trait path/i)
    expect(() =>
      buildOryUpdateBody(
        'registration',
        [
          { name: 'traits.profile', value: 'scalar' },
          { name: 'traits.profile.nickname', value: 'Pat' },
        ],
        'synthetic-csrf',
        'password'
      )
    ).toThrow(/conflicting trait paths/i)
  })

  it('rejects flows outside the configured browser action and unsupported methods', () => {
    const flow = parseOryFlow('registration', observedFlows.registration)
    const foreignFlow = {
      ...flow,
      ui: {
        ...flow.ui,
        action:
          'https://attacker.example.test/self-service/registration?flow=redacted-registration-flow-id',
      },
    }

    expect(() => projectOryFlow('registration', foreignFlow, SDK_BASE)).toThrow(
      /flow action is not trusted/i
    )
    expect(() => buildOryUpdateBody('login', [], 'synthetic-csrf', 'oidc')).toThrow(
      /password method is required/i
    )
  })

  it('projects flow-level messages and redacts submitted values from them', () => {
    const flow = parseOryFlow('login', observedFlows.login)
    const withMessages = {
      ...flow,
      ui: {
        ...flow.ui,
        messages: [
          observedFlows.loginValidation.error,
          { id: 1, type: 'error', text: `rejected redacted-login-csrf-token` },
        ],
      },
    }

    expect(projectOryFlow('login', withMessages, SDK_BASE).messages).toEqual([
      observedFlows.loginValidation.error.text,
      'rejected [redacted]',
    ])
  })

  function messagesFor(email: string, password: string, texts: string[]): string[] {
    const flow = parseOryFlow('registration', observedFlows.registration)
    for (const node of flow.ui.nodes) {
      const attributes = node.attributes as { name?: string; value?: string }
      if (attributes.name === 'traits.email') attributes.value = email
      if (attributes.name === 'password') attributes.value = password
    }
    flow.ui.messages = texts.map((text, id) => ({ id, type: 'error', text }))
    return projectOryFlow('registration', flow, SDK_BASE).messages
  }

  it.each(['a', 'on'])('leaves a message unchanged for the short trait value "%s"', (value) => {
    const text = 'a password on an account is not valid'

    expect(messagesFor(value, '', [text])).toEqual([text])
  })

  it('redacts a trait value only as a whole token', () => {
    expect(messagesFor('mail', '', ['"mail" is taken', 'mail, or email, is taken'])).toEqual([
      '"[redacted]" is taken',
      '[redacted], or email, is taken',
    ])
    expect(messagesFor('pat+x@example.test', '', ['pat+x@example.test is taken'])).toEqual([
      '[redacted] is taken',
    ])
  })

  it('redacts a password wherever it appears, however short', () => {
    expect(messagesFor('', 'q7', ['rejected xq7x'])).toEqual(['rejected x[redacted]x'])
  })

  it.each([
    ['not an object', null],
    ['no ui', {}],
    ['no nodes', { ui: {} }],
    ['a node without messages', { ui: { nodes: [{}] } }],
  ])('rejects a flow payload with %s', (_label, payload) => {
    expect(() => parseOryFlow('login', payload)).toThrow(/response is invalid/)
  })

  it.each([
    ['another path', `${SDK_BASE}/self-service/settings?flow=redacted-login-flow-id`],
    ['another flow', `${SDK_BASE}/self-service/login?flow=other`],
    [
      'embedded credentials',
      'https://user:pw@kratos.example.test/self-service/login?flow=redacted-login-flow-id',
    ],
    ['an unparsable URL', 'http://['],
  ])('rejects an action with %s', (_label, action) => {
    const flow = parseOryFlow('login', observedFlows.login)

    expect(() =>
      projectOryFlow('login', { ...flow, ui: { ...flow.ui, action } }, SDK_BASE)
    ).toThrow(/not trusted/)
  })

  it('rejects API flows and flows without a CSRF token', () => {
    const flow = parseOryFlow('login', observedFlows.login)

    expect(() => projectOryFlow('login', { ...flow, type: 'api' }, SDK_BASE)).toThrow(
      /not a browser flow/
    )
    expect(() => extractOryCsrfToken({ ...flow, ui: { ...flow.ui, nodes: [] } })).toThrow(
      /did not include a browser CSRF token/
    )
  })

  it.each([
    ['login', [], '', /CSRF token is missing/],
    ['login', [{ name: 'identifier', value: 'a@example.test' }], 'csrf', /Enter a password/],
    ['login', [{ name: 'password', value: 'synthetic' }], 'csrf', /Enter your email/],
    ['registration', [{ name: 'password', value: 'synthetic' }], 'csrf', /identity fields/],
    ['registration', [{ name: 'traits.email', value: 'a@example.test' }], 'csrf', /password/],
    ['registration', [{ name: 'traits..email', value: 'x' }], 'csrf', /invalid trait path/],
    [
      'registration',
      [
        { name: 'traits.name.first', value: 'Pat' },
        { name: 'traits.name', value: 'Pat' },
      ],
      'csrf',
      /conflicting trait paths/,
    ],
  ] as const)('refuses an incomplete %s body %#', (mode, fields, csrf, message) => {
    const build = () =>
      mode === 'login'
        ? buildOryUpdateBody('login', [...fields], csrf, 'password')
        : buildOryUpdateBody('registration', [...fields], csrf, 'password')

    expect(build).toThrow(message)
    expect(OryFormError).toBeTypeOf('function')
    expect(build).toThrow(OryFormError)
  })

  it('keeps a blank required trait for Kratos to reject', () => {
    const body = buildOryUpdateBody(
      'registration',
      [
        { name: 'traits.email', value: '', required: true },
        { name: 'traits.nickname', value: '', required: false },
        { name: 'password', value: 'synthetic' },
      ],
      'csrf',
      'password'
    )

    expect(body).toMatchObject({ traits: { email: '' } })
    expect(body).not.toHaveProperty('traits.nickname')
  })

  it('merges sibling traits under one object', () => {
    const body = buildOryUpdateBody(
      'registration',
      [
        { name: 'traits.name.first', value: 'Pat' },
        { name: 'traits.name.last', value: 'Lee' },
        { name: 'password', value: 'synthetic' },
      ],
      'csrf',
      'password'
    )

    expect(body).toMatchObject({ traits: { name: { first: 'Pat', last: 'Lee' } } })
  })
})
