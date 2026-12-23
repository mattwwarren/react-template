import { describe, expect, it } from 'vitest'
import observedFlows from '@/mocks/fixtures/ory.json'
import { buildOryUpdateBody, extractOryCsrfToken, parseOryFlow, projectOryFlow } from '../oryForm'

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
})
