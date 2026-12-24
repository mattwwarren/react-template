import { HttpResponse, http } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import fixture from '@/mocks/fixtures/ory.json'
import { server } from '@/test/setup'
import {
  bindOryActivationSession,
  parseOryActivationFlow,
  projectOryActivationFlow,
} from '../oryActivation'
import { cleanupOryActivation } from '../oryActivationSession'

const SDK = 'https://kratos.example.test'
const RECOVERY_SESSION = {
  id: 'session-a',
  active: true,
  identity: { id: 'identity-1' },
  authentication_methods: [{ method: 'code_recovery', aal: 'aal1' }],
}

afterEach(() => vi.unstubAllEnvs())

describe('activation message redaction', () => {
  it('leaves wording intact when the flow has no CSRF token and a method named "code"', () => {
    const flow = parseOryActivationFlow('recovery', structuredClone(fixture.recoveryCodeRejected))

    const projected = projectOryActivationFlow('recovery', flow, SDK)

    expect(projected.form.messages).toEqual(['The recovery code is invalid.'])
  })

  it('uses a fixed sign-out verification fallback instead of provider recovery text', async () => {
    vi.stubEnv('VITE_ORY_SDK_URL', SDK)
    let reads = 0
    server.use(
      http.get(`${SDK}/sessions/whoami`, () => {
        reads += 1
        return reads < 3
          ? HttpResponse.json(RECOVERY_SESSION)
          : new HttpResponse(null, { status: 403 })
      }),
      http.get(`${SDK}/self-service/logout/browser`, () =>
        HttpResponse.json({ logout_token: 'synthetic-logout-token', logout_url: '/logout' })
      ),
      http.get(`${SDK}/self-service/logout`, () => new HttpResponse(null, { status: 204 }))
    )
    const binding = bindOryActivationSession(
      RECOVERY_SESSION,
      RECOVERY_SESSION.identity.id,
      null,
      1
    )
    if (!binding) throw new Error('Recovery session did not bind.')

    await expect(cleanupOryActivation(binding, () => true)).resolves.toEqual({
      status: 'failed',
      message: 'Sign-out could not be verified.',
    })
  })
})
