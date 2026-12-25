import { screen, waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getOryMockCounts } from '@/mocks/handlers/ory'
import { makeSession, setMockSession } from '@/mocks/handlers/oryState'
import {
  cleanupOry,
  LOGOUT_UPDATE,
  renderOryActivation,
  SETTINGS_FLOW,
  SETTINGS_UPDATE,
  stubOryEnv,
} from '@/test/ory'
import { RECOVERY_ID, redeemCode, SETTINGS_ID, setPassword } from '@/test/oryActivation'
import { server } from '@/test/setup'

const SIGN_OUT = /sign out and go to sign in/i
const SIGN_OUT_FAILED =
  'Sign-out could not be verified. Select Sign out and go to sign in to try signing out again.'
const FORM_SIGN_OUT_FAILED =
  'Sign-out could not be verified. You can continue setting your password.'
const LOAD_FAILED = 'We could not load your invitation details. Select Try again to reload them.'

beforeEach(stubOryEnv)

afterEach(() => {
  cleanupOry()
  sessionStorage.clear()
})

/** Fails the first sign-out completion only, and counts settings flow reads. */
function failFirstSignOut() {
  const seen = { logouts: 0, flowReads: 0 }
  server.use(
    http.get(LOGOUT_UPDATE, () => {
      seen.logouts += 1
      return seen.logouts === 1 ? new HttpResponse(null, { status: 500 }) : undefined
    }),
    http.get(SETTINGS_FLOW, () => {
      seen.flowReads += 1
      return undefined
    })
  )
  return seen
}

async function expectSignOutFailure(signOut: HTMLElement) {
  const failure = await screen.findByText(SIGN_OUT_FAILED)
  expect(failure).toHaveAttribute('role', 'alert')
  await waitFor(() => expect(signOut).toHaveAttribute('aria-disabled', 'false'))
  expect(signOut).toHaveFocus()
}

describe('Ory invite activation manual sign-out', () => {
  it('keeps a refused unsaved form visible and signs out on the next attempt', async () => {
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
    await redeemCode(view.user)
    let passwordAttempts = 0
    server.use(
      http.post(SETTINGS_UPDATE, () => {
        passwordAttempts += 1
        return HttpResponse.json({ error: { id: 'self_service_flow_expired' } }, { status: 410 })
      })
    )
    const seen = failFirstSignOut()
    await setPassword(view.user)
    const original = await screen.findByRole('alert')
    const signOut = await screen.findByRole('button', { name: SIGN_OUT })
    const flowReads = seen.flowReads

    await view.user.click(signOut)

    await expectSignOutFailure(signOut)
    expect(original).toHaveTextContent(
      'Your password was not changed and this form can no longer be used.'
    )
    expect(screen.getByRole('heading', { name: 'Set your password' })).toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: 'Finishing invitation setup' })
    ).not.toBeInTheDocument()

    await view.user.click(signOut)

    expect(await screen.findByRole('button', { name: /^sign in$/i })).toBeInTheDocument()
    expect(seen.logouts).toBe(2)
    expect(passwordAttempts).toBe(1)
    expect(seen.flowReads).toBe(flowReads)
  })

  it('keeps load retry and manual sign-out separate on a transient settings failure', async () => {
    setMockSession(
      makeSession(
        'invitee@example.test',
        'synthetic-bound-recovery-session',
        'synthetic-identity-789',
        'code_recovery'
      )
    )
    const seen = failFirstSignOut()
    server.use(
      http.get(SETTINGS_FLOW, () => new HttpResponse(null, { status: 500 }), { once: true })
    )
    const view = renderOryActivation(`/settings?flow=${SETTINGS_ID}`)
    const signOut = await screen.findByRole('button', { name: SIGN_OUT })
    expect(await screen.findByRole('alert')).toHaveTextContent(LOAD_FAILED)

    await view.user.click(signOut)

    await expectSignOutFailure(signOut)
    expect(screen.getByText(LOAD_FAILED)).toHaveAttribute('role', 'alert')
    expect(screen.getByRole('button', { name: /^try again$/i })).toBeInTheDocument()

    await view.user.click(signOut)

    expect(await screen.findByRole('button', { name: /^sign in$/i })).toBeInTheDocument()
    expect(seen.logouts).toBe(2)
    // The one-off failing read is answered before the counter sees it.
    expect(seen.flowReads).toBe(0)
    expect(getOryMockCounts().passwordSubmissions).toBe(0)
  })

  it('announces a late manual sign-out failure beside the loaded password form', async () => {
    setMockSession(
      makeSession(
        'invitee@example.test',
        'synthetic-bound-recovery-session',
        'synthetic-identity-789',
        'code_recovery'
      )
    )
    const seen = { logouts: 0 }
    let signalLogoutEntry: () => void = () => undefined
    let releaseLogout = () => undefined
    const logoutEntered = new Promise<void>((resolve) => {
      signalLogoutEntry = resolve
    })
    const heldLogout = new Promise<void>((resolve) => {
      releaseLogout = resolve
    })
    server.use(
      http.get(LOGOUT_UPDATE, async () => {
        seen.logouts += 1
        if (seen.logouts === 1) {
          signalLogoutEntry()
          await heldLogout
          return new HttpResponse(null, { status: 500 })
        }
        return undefined
      }),
      http.get(SETTINGS_FLOW, () => new HttpResponse(null, { status: 500 }), { once: true })
    )
    const view = renderOryActivation(`/settings?flow=${SETTINGS_ID}`)

    try {
      const signOut = await screen.findByRole('button', { name: SIGN_OUT })
      expect(await screen.findByRole('alert')).toHaveTextContent(LOAD_FAILED)
      await view.user.click(signOut)
      await logoutEntered

      await view.user.click(screen.getByRole('button', { name: /^try again$/i }))
      const password = await screen.findByLabelText(/^password$/i)
      await view.user.type(password, 'Synthetic-retained-password-145')
      expect(password).toHaveFocus()
      expect(password).toHaveValue('Synthetic-retained-password-145')
      expect(screen.queryByText(FORM_SIGN_OUT_FAILED)).not.toBeInTheDocument()

      releaseLogout()
      const alert = await screen.findByText(FORM_SIGN_OUT_FAILED)
      expect(alert).toHaveAttribute('role', 'alert')
      expect(password).toHaveFocus()
      expect(password).toHaveValue('Synthetic-retained-password-145')
      expect(getOryMockCounts().passwordSubmissions).toBe(0)
      expect(seen.logouts).toBe(1)
    } finally {
      releaseLogout()
    }
  })

  it('reloads the form without signing anyone out after a failed sign-out', async () => {
    setMockSession(
      makeSession(
        'invitee@example.test',
        'synthetic-bound-recovery-session',
        'synthetic-identity-789',
        'code_recovery'
      )
    )
    const seen = failFirstSignOut()
    server.use(
      http.get(SETTINGS_FLOW, () => new HttpResponse(null, { status: 500 }), { once: true })
    )
    const view = renderOryActivation(`/settings?flow=${SETTINGS_ID}`)
    const signOut = await screen.findByRole('button', { name: SIGN_OUT })
    await view.user.click(signOut)
    await expectSignOutFailure(signOut)

    await view.user.click(screen.getByRole('button', { name: /^try again$/i }))

    expect(await screen.findByLabelText(/^password$/i)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(seen.logouts).toBe(1)
    expect(getOryMockCounts().passwordSubmissions).toBe(0)
  })
})
