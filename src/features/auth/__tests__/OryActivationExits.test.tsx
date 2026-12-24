import { screen } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createOryProvider, recheckOrySession } from '@/auth/providers/ory'
import { getOryMockCounts } from '@/mocks/handlers/ory'
import { makeSession, setMockSession } from '@/mocks/handlers/oryState'
import { cleanupOry, renderOryActivation, SETTINGS_UPDATE, stubOryEnv, WHOAMI } from '@/test/ory'
import { RECOVERY_ID, redeemCode, SETTINGS_ID, setPassword } from '@/test/oryActivation'
import { server } from '@/test/setup'

beforeEach(stubOryEnv)

afterEach(() => {
  cleanupOry()
  sessionStorage.clear()
})

async function reachPassword() {
  const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
  await redeemCode(view.user)
  return view
}

function signedOutFromNowOn() {
  server.use(http.get(WHOAMI, () => new HttpResponse(null, { status: 401 })))
}

describe('Ory invite activation exits', () => {
  it('writes nothing when the recovery session ended before the password write', async () => {
    const view = await reachPassword()
    signedOutFromNowOn()

    await setPassword(view.user)

    expect(await screen.findByRole('alert')).toHaveTextContent(/password was not changed/i)
    expect(await screen.findByRole('link', { name: /return to sign in/i })).toBeInTheDocument()
    expect(screen.queryByLabelText(/^password$/i)).not.toBeInTheDocument()
    expect(getOryMockCounts().passwordSubmissions).toBe(0)
  })

  it('reaches the sign-in form when the app booted on a recovery session that then ended', async () => {
    setMockSession(
      makeSession(
        'invitee@example.test',
        'synthetic-recovery-session-111',
        'synthetic-identity-789',
        'code_recovery'
      )
    )
    // As at app boot: the provider exists and has seen the recovery session.
    createOryProvider()
    await expect(recheckOrySession()).resolves.toMatchObject({ status: 'authenticated' })
    server.use(
      http.post(SETTINGS_UPDATE, () => {
        setMockSession(null)
        return HttpResponse.json({ error: { id: 'session_inactive' } }, { status: 401 })
      })
    )
    const view = renderOryActivation(`/settings?flow=${SETTINGS_ID}`)
    await setPassword(view.user)

    await view.user.click(await screen.findByRole('link', { name: /return to sign in/i }))

    expect(await screen.findByRole('button', { name: /^sign in$/i })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /dashboard/i })).not.toBeInTheDocument()
  })
})
