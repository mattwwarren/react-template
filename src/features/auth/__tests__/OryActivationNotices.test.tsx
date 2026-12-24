import { screen } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fixture from '@/mocks/fixtures/ory.json'
import { makeSession, setMockSession } from '@/mocks/handlers/oryState'
import {
  cleanupOry,
  LOGOUT_UPDATE,
  renderOryActivation,
  SDK_URL,
  SETTINGS_FLOW,
  SETTINGS_UPDATE,
  stubOryEnv,
} from '@/test/ory'
import {
  CLEANUP_RETRY_PASSWORD,
  CSRF_ROTATED_PASSWORD,
  RECOVERY_ID,
  REPLACEMENT_PASSWORD,
  redeemCode,
  SETTINGS_ID,
  setPassword,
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

describe('Ory invite activation notices', () => {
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
    expect(screen.getByText(notApplied)).toHaveTextContent(
      'The password from your earlier attempt was saved. The one you just entered was not applied.'
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Sign-out could not be verified. Select Retry cleanup to try signing out again.'
    )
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
    expect(alert).toHaveTextContent(
      'The password from your earlier attempt was saved. The one you just entered was not applied. Your sign-in changed during activation. We left the current session and organization selection intact. Sign in with the earlier password.'
    )
    expect(alert).not.toHaveTextContent(/open a new invitation/i)
    expect(screen.getByRole('link', { name: /go to sign in/i })).toBeInTheDocument()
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

    expect(
      await screen.findByText('Ending the temporary invitation session before sign-in.')
    ).toHaveAttribute('role', 'status')
    release()
    expect(await screen.findByRole('button', { name: /^sign in$/i })).toBeInTheDocument()
  })

  it('keeps a password save visible when the saved screen detects a changed session', async () => {
    const first = await reachPassword()
    await setPassword(first.user, CLEANUP_RETRY_PASSWORD)
    await screen.findByRole('button', { name: /retry cleanup/i })
    first.unmount()

    server.use(
      http.get(LOGOUT_UPDATE, () => {
        setMockSession(
          makeSession(
            'invitee@example.test',
            'synthetic-replacement-recovery-session',
            'synthetic-identity-789',
            'code_recovery'
          )
        )
        return new HttpResponse(null, { status: 500 })
      })
    )
    const view = renderOryActivation(`/settings?flow=${SETTINGS_ID}`)
    expect(await screen.findByRole('heading', { name: 'Password saved' })).toBeInTheDocument()

    await view.user.click(
      await screen.findByRole('button', { name: /sign out and go to sign in/i })
    )

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(
      'Your password was saved. Your sign-in changed during activation. We left the current session and organization selection intact. Sign in with your new password.'
    )
    expect(alert).not.toHaveTextContent(/open a new invitation/i)
    expect(screen.getByRole('link', { name: /go to sign in/i })).toBeInTheDocument()
  })
})
