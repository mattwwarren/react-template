import { screen, waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createOryProvider, recheckOrySession } from '@/auth/providers/ory'
import fixture from '@/mocks/fixtures/ory.json'
import { getOryMockCounts } from '@/mocks/handlers/ory'
import { makeSession, setMockSession } from '@/mocks/handlers/oryState'
import {
  cleanupOry,
  LOGOUT_UPDATE,
  RECOVERY_FLOW,
  RECOVERY_UPDATE,
  renderOryActivation,
  SDK_URL,
  SETTINGS_FLOW,
  SETTINGS_UPDATE,
  stubOryEnv,
  WHOAMI,
} from '@/test/ory'
import {
  CLEANUP_RETRY_PASSWORD,
  CSRF_ROTATED_PASSWORD,
  RECOVERY_ID,
  REPLACEMENT_PASSWORD,
  redeemCode,
  SETTINGS_ID,
  setPassword,
  submitCode,
} from '@/test/oryActivation'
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

  it('does not adopt a recovery session that existed before a lost code submit', async () => {
    setMockSession(
      makeSession(
        'other@example.test',
        'synthetic-other-recovery-session',
        'synthetic-other-identity',
        'code_recovery'
      )
    )
    let settingsCreations = 0
    server.use(
      http.get(`${SDK_URL}/self-service/settings/browser`, () => {
        settingsCreations += 1
        return undefined
      })
    )
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
    await screen.findByLabelText(/recovery code/i)
    const passed = structuredClone(fixture.recoveryCode)
    passed.state = 'passed_challenge'
    passed.ui.action = `${SDK_URL}/self-service/recovery?flow=${passed.id}`
    server.use(
      http.post(RECOVERY_UPDATE, () => HttpResponse.error()),
      http.get(RECOVERY_FLOW, () => HttpResponse.json(passed))
    )

    await submitCode(view.user)

    expect(await screen.findByRole('alert')).toHaveTextContent(/could not confirm the code/i)
    expect(screen.queryByLabelText(/^password$/i)).not.toBeInTheDocument()
    expect(settingsCreations).toBe(0)
  })

  it('says the newly typed password was not applied when the earlier one had been saved', async () => {
    const view = await reachPassword()
    let writes = 0
    server.use(
      http.post(SETTINGS_UPDATE, () => {
        writes += 1
        return HttpResponse.error()
      }),
      http.get(SETTINGS_FLOW, () => HttpResponse.error(), { once: true })
    )
    await setPassword(view.user)
    expect(await screen.findByText(/could not confirm whether the password/i)).toBeInTheDocument()

    const saved = structuredClone(fixture.settingsSuccess)
    saved.ui.action = `${SDK_URL}/self-service/settings?flow=next`
    server.use(http.get(SETTINGS_FLOW, () => HttpResponse.json(saved)))
    await setPassword(view.user, REPLACEMENT_PASSWORD)

    expect(await screen.findByRole('button', { name: /^sign in$/i })).toBeInTheDocument()
    expect(
      screen.getByText(/earlier attempt was saved\. the one you just entered was not applied/i)
    ).toBeInTheDocument()
    expect(screen.queryByText(/^password set\./i)).not.toBeInTheDocument()
    expect(writes).toBe(1)
  })

  it('announces a failed sign-out from a dead screen and keeps focus on the button', async () => {
    const first = await reachPassword()
    await setPassword(first.user, CLEANUP_RETRY_PASSWORD)
    await screen.findByRole('button', { name: /retry cleanup/i })
    first.unmount()
    server.use(http.get(LOGOUT_UPDATE, () => new HttpResponse(null, { status: 500 })))
    const view = renderOryActivation(`/settings?flow=${SETTINGS_ID}`)
    const signOut = await screen.findByRole('button', { name: /sign out and go to sign in/i })

    await view.user.click(signOut)

    expect(await screen.findByRole('alert')).toHaveTextContent(/sign-out could not be verified/i)
    // This screen has no cleanup button to send anyone looking for.
    expect(screen.getByRole('alert')).not.toHaveTextContent(/retry cleanup/i)
    expect(signOut).toHaveFocus()
    expect(screen.getByRole('heading', { name: 'Password saved' })).toBeInTheDocument()
  })

  it('ends on a safe exit when the settings flow expired while the screen was open', async () => {
    const expired = structuredClone(fixture.settings)
    expired.ui.action = `${SDK_URL}/self-service/settings?flow=${expired.id}`
    expired.expires_at = '2000-01-01T00:00:00.000Z'
    server.use(http.get(SETTINGS_FLOW, () => HttpResponse.json(expired)))
    const view = await reachPassword()

    await setPassword(view.user)

    expect(await screen.findByRole('alert')).toHaveTextContent(/invalid, expired or already used/i)
    expect(
      await screen.findByRole('button', { name: /sign out and go to sign in/i })
    ).toBeInTheDocument()
    expect(screen.queryByLabelText(/^password$/i)).not.toBeInTheDocument()
    expect(getOryMockCounts().passwordSubmissions).toBe(0)
  })

  const tooOften = 'The request was submitted too often. Please request another code.'
  it.each([
    ['the submit is refused 403', 403, { id: 'security_csrf_violation' }],
    ['a flow is gone', 404, { code: 404 }],
    ['a flow is 410', 410, { id: 'self_service_flow_expired' }],
    // Observed shapes, without a flow body.
    [
      'the code is used up with continue_with on',
      400,
      {
        code: 400,
        reason: tooOften,
        details: { continue_with: [{ action: 'show_recovery_ui', flow: { id: 'next' } }] },
      },
    ],
  ])('leaves a dead code form when %s', async (_when, status, error) => {
    server.use(http.post(RECOVERY_UPDATE, () => HttpResponse.json({ error }, { status })))
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)

    await submitCode(view.user)

    expect(await screen.findByRole('alert')).toHaveTextContent(/ask the operator for a new/i)
    expect(await screen.findByRole('link', { name: /return to sign in/i })).toBeInTheDocument()
    expect(screen.queryByLabelText(/recovery code/i)).not.toBeInTheDocument()
  })

  it('explains the interruption when the exit probe finds another session', async () => {
    server.use(
      http.post(SETTINGS_UPDATE, () =>
        HttpResponse.json({ error: { id: 'self_service_flow_expired' } }, { status: 410 })
      )
    )
    const view = await reachPassword()
    let reads = 0
    server.use(
      // The pre-write and post-failure reads still match; the exit probe finds another sign-in.
      http.get(WHOAMI, () => {
        reads += 1
        return reads < 3
          ? undefined
          : HttpResponse.json({
              id: 'synthetic-other-session',
              active: true,
              identity: { id: 'synthetic-other-identity', traits: {} },
              authentication_methods: [{ method: 'password' }],
            })
      })
    )

    await setPassword(view.user)

    expect(await screen.findByText(/sign-in changed during activation/i)).toHaveAttribute(
      'role',
      'alert'
    )
    expect(screen.getByRole('link', { name: /go to sign in/i })).toBeInTheDocument()
    expect(screen.queryByText(/loading invitation details/i)).not.toBeInTheDocument()
  })

  it('shows no restart notice on a saved screen reached with history state', async () => {
    const first = await reachPassword()
    await setPassword(first.user, CLEANUP_RETRY_PASSWORD)
    await screen.findByRole('button', { name: /retry cleanup/i })
    first.unmount()

    renderOryActivation({
      pathname: '/settings',
      search: `?flow=${SETTINGS_ID}`,
      state: { formReset: true },
    })

    expect(await screen.findByRole('heading', { name: 'Password saved' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByText(/nothing was changed/i)).not.toBeInTheDocument()
  })

  it('drops the restart notice when the replacement settings flow fails to load', async () => {
    const view = await reachPassword()
    server.use(http.get(SETTINGS_FLOW, () => new HttpResponse(null, { status: 500 })))

    await setPassword(view.user, CSRF_ROTATED_PASSWORD)

    expect(await screen.findByRole('button', { name: /try again/i })).toBeInTheDocument()
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(screen.queryByText(/nothing was changed/i)).not.toBeInTheDocument()
  })

  async function saveEarlierThen(password: string) {
    const view = await reachPassword()
    server.use(
      http.post(SETTINGS_UPDATE, () => HttpResponse.error()),
      http.get(SETTINGS_FLOW, () => HttpResponse.error(), { once: true })
    )
    await setPassword(view.user)
    await screen.findByText(/could not confirm whether the password/i)
    const saved = structuredClone(fixture.settingsSuccess)
    saved.ui.action = `${SDK_URL}/self-service/settings?flow=next`
    server.use(http.get(SETTINGS_FLOW, () => HttpResponse.json(saved)))
    await setPassword(view.user, password)
    return view
  }

  const notApplied = /earlier attempt was saved\. the one you just entered was not applied/i

  it('keeps saying the earlier password was saved after sign-out fails', async () => {
    server.use(http.get(LOGOUT_UPDATE, () => new HttpResponse(null, { status: 500 })))

    await saveEarlierThen(REPLACEMENT_PASSWORD)

    expect(await screen.findByRole('button', { name: /retry cleanup/i })).toBeInTheDocument()
    expect(screen.getByText(notApplied)).toHaveTextContent(/sign-out could not be verified/i)
  })

  it('keeps saying the earlier password was saved when the sign-in changed', async () => {
    server.use(
      http.get(LOGOUT_UPDATE, () => {
        setMockSession(
          makeSession('other@example.test', 'synthetic-other-session', 'synthetic-other-identity')
        )
        return new HttpResponse(null, { status: 500 })
      })
    )

    await saveEarlierThen(REPLACEMENT_PASSWORD)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/sign-in changed during activation/i)
    expect(alert).toHaveTextContent(notApplied)
  })

  it('announces sign-out progress on the saved screen', async () => {
    const first = await reachPassword()
    await setPassword(first.user, CLEANUP_RETRY_PASSWORD)
    await screen.findByRole('button', { name: /retry cleanup/i })
    first.unmount()
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    server.use(
      http.get(LOGOUT_UPDATE, async () => {
        await held
        return undefined
      })
    )
    const view = renderOryActivation(`/settings?flow=${SETTINGS_ID}`)

    await view.user.click(
      await screen.findByRole('button', { name: /sign out and go to sign in/i })
    )

    expect(await screen.findByText('Ending the temporary invitation session…')).toHaveAttribute(
      'role',
      'status'
    )
    release()
    expect(await screen.findByRole('button', { name: /^sign in$/i })).toBeInTheDocument()
  })

  it('announces a second failed session check in the same live region', async () => {
    server.use(
      http.post(SETTINGS_UPDATE, () =>
        HttpResponse.json({ error: { id: 'self_service_flow_expired' } }, { status: 410 })
      )
    )
    const view = await reachPassword()
    let reads = 0
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    server.use(
      // The pre-write and post-failure reads pass; every exit probe fails, the second one late.
      http.get(WHOAMI, async () => {
        reads += 1
        if (reads < 3) return undefined
        if (reads > 3) await held
        return new HttpResponse(null, { status: 500 })
      })
    )
    await setPassword(view.user)
    const region = await screen.findByText(/could not check whether you are still signed in/i)

    await view.user.click(screen.getByRole('button', { name: /check again/i }))

    // One region throughout, so each change of its text is announced.
    await waitFor(() => expect(region).toHaveTextContent('Checking your sign-in…'))
    expect(region).toHaveAttribute('role', 'status')
    release()
    await waitFor(() => expect(region).toHaveTextContent(/could not check/i))
    expect(region).toBeInTheDocument()
  })

  it('keeps the doubt about an unconfirmed write when the flow then expires', async () => {
    const view = await reachPassword()
    server.use(
      http.post(SETTINGS_UPDATE, () => HttpResponse.error()),
      http.get(SETTINGS_FLOW, () => HttpResponse.error(), { once: true })
    )
    await setPassword(view.user)
    await screen.findByText(/could not confirm whether the password/i)
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2999-01-01T00:00:00.000Z'))

    await setPassword(view.user, REPLACEMENT_PASSWORD)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /could not confirm whether your password changed.*try signing in with the new password/i
    )
    later.mockRestore()
  })

  it('tells a disabled account apart from a dead invitation', async () => {
    server.use(
      http.post(RECOVERY_UPDATE, () =>
        HttpResponse.json(
          { error: { code: 401, reason: 'This account was disabled.' } },
          { status: 401 }
        )
      )
    )
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)

    await submitCode(view.user)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This account is disabled. Contact your administrator for help.'
    )
    expect(await screen.findByRole('link', { name: /return to sign in/i })).toBeInTheDocument()
    expect(screen.queryByLabelText(/recovery code/i)).not.toBeInTheDocument()
  })
})
