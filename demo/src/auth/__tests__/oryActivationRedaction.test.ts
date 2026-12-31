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
import { recheckOrySession, resetOryAuth } from '../providers/ory'

const SDK = 'https://kratos.example.test'
const RECOVERY_SESSION = {
  id: 'session-a',
  active: true,
  identity: { id: 'identity-1' },
  authentication_methods: [{ method: 'code_recovery', aal: 'aal1' }],
}

afterEach(() => {
  resetOryAuth()
  vi.unstubAllEnvs()
})

// The provider check only calls a session authenticated when it carries an email trait.
const SIGNED_IN_SESSION = {
  ...RECOVERY_SESSION,
  identity: { ...RECOVERY_SESSION.identity, traits: { email: 'invitee@example.test' } },
}

const stillSignedIn = () => HttpResponse.json(SIGNED_IN_SESSION)
const signedOut = () => new HttpResponse(null, { status: 401 })

/** Answers whoami by read number, and logout with the given token. */
function serveSignOut(
  whoami: (read: number) => Response | Promise<Response>,
  logoutToken = 'synthetic-logout-token'
) {
  vi.stubEnv('VITE_ORY_SDK_URL', SDK)
  let reads = 0
  server.use(
    http.get(`${SDK}/sessions/whoami`, () => {
      reads += 1
      return whoami(reads)
    }),
    http.get(`${SDK}/self-service/logout/browser`, () =>
      HttpResponse.json({ logout_token: logoutToken, logout_url: '/logout' })
    ),
    http.get(`${SDK}/self-service/logout`, () => new HttpResponse(null, { status: 204 }))
  )
}

function cleanUpBoundSession() {
  const binding = bindOryActivationSession(RECOVERY_SESSION, RECOVERY_SESSION.identity.id, null, 1)
  if (!binding) throw new Error('Recovery session did not bind.')
  return cleanupOryActivation(binding, () => true)
}

describe('activation message redaction', () => {
  it('leaves wording intact when the flow has no CSRF token and a method named "code"', () => {
    const flow = parseOryActivationFlow('recovery', structuredClone(fixture.recoveryCodeRejected))

    const projected = projectOryActivationFlow('recovery', flow, SDK)

    expect(projected.form.messages).toEqual(['The recovery code is invalid.'])
  })

  it('uses a fixed sign-out verification fallback instead of provider recovery text', async () => {
    serveSignOut((read) => (read < 3 ? stillSignedIn() : new HttpResponse(null, { status: 403 })))

    await expect(cleanUpBoundSession()).resolves.toEqual({
      status: 'failed',
      message: 'Sign-out could not be verified.',
    })
  })
})

describe('activation sign-out reasons', () => {
  it('reports a logout flow that carries no token', async () => {
    serveSignOut(stillSignedIn, '')

    await expect(cleanUpBoundSession()).resolves.toEqual({
      status: 'failed',
      message: 'The sign-out flow was incomplete.',
    })
  })

  it('reports a session that the provider check still finds signed in', async () => {
    serveSignOut(stillSignedIn)

    await expect(cleanUpBoundSession()).resolves.toEqual({
      status: 'failed',
      message: 'The invitation session is still active.',
    })
  })

  it('reports a session that returns after the provider check saw it gone', async () => {
    // Reads: first, before completion, provider check, final.
    serveSignOut((read) => (read === 3 ? signedOut() : stillSignedIn()))

    await expect(cleanUpBoundSession()).resolves.toEqual({
      status: 'failed',
      message: 'The invitation session is still active.',
    })
  })

  it('reports a provider check that a newer check superseded', async () => {
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let verificationStarted = () => {}
    const verifying = new Promise<void>((resolve) => {
      verificationStarted = resolve
    })
    serveSignOut(async (read) => {
      if (read < 3) return stillSignedIn()
      if (read === 3) {
        verificationStarted()
        await held
      }
      return signedOut()
    })
    const cleanup = cleanUpBoundSession()
    await verifying

    await recheckOrySession()
    release()

    await expect(cleanup).resolves.toEqual({
      status: 'failed',
      message: 'Sign-out verification changed.',
    })
  })
})
