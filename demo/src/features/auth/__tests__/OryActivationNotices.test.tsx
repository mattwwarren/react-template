import { screen, waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getSelectedOrganization, setSelectedOrganization } from '@/lib/organization'
import fixture from '@/mocks/fixtures/ory.json'
import { getOryMockCounts } from '@/mocks/handlers/ory'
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

interface StatusNodes {
  progress: Element
  saved: Element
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

  async function saveEarlierThen(password: string, beforeSecondSubmit?: () => void) {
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
    beforeSecondSubmit?.()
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
    expect(screen.getByRole('heading', { name: 'Password saved' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /go to sign in/i })).toBeInTheDocument()
  })

  function holdSignOut() {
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
    return () => release()
  }

  const progress = 'Ending the temporary invitation session…'

  async function expectNoticeBesideProgress(regions: StatusNodes, notice: string) {
    await waitFor(() => expect(regions.progress).toHaveTextContent(progress))
    await waitFor(() => expect(regions.saved).toHaveTextContent(notice))
    expect(regions.progress).toBeInTheDocument()
    expect(regions.saved).toBeInTheDocument()
    expect(regions.saved).not.toBe(regions.progress)
    expect(regions.saved).toHaveAttribute('role', 'status')
    expect(regions.progress).toHaveAttribute('role', 'status')
  }

  function liveRegion(): Element {
    const region = document.querySelector('[aria-live="polite"]')
    if (!region) throw new Error('The live region is missing.')
    return region
  }

  function captureEmptyStatuses(): StatusNodes {
    const progress = liveRegion()
    const saved = [...document.querySelectorAll('[role="status"]')].find(
      (region) => region !== progress && region.textContent?.trim() === ''
    )
    if (!saved) throw new Error('The persistent saved status is missing or not empty.')
    expect(progress).toBeEmptyDOMElement()
    expect(saved).toBeEmptyDOMElement()
    return { progress, saved }
  }

  it('keeps the saved notice beside the progress of automatic sign-out', async () => {
    const release = holdSignOut()
    try {
      const view = await reachPassword()
      const regions = captureEmptyStatuses()

      await setPassword(view.user)

      await expectNoticeBesideProgress(regions, 'Password set.')
    } finally {
      release()
    }
    expect(await screen.findByRole('button', { name: /^sign in$/i })).toBeInTheDocument()
  })

  it('keeps the earlier-password notice beside the progress of automatic sign-out', async () => {
    const release = holdSignOut()
    let regions: StatusNodes | undefined
    try {
      await saveEarlierThen(REPLACEMENT_PASSWORD, () => {
        regions = captureEmptyStatuses()
      })
      if (!regions) throw new Error('Status nodes were not captured before the second submit.')
      await expectNoticeBesideProgress(
        regions,
        'The password from your earlier attempt was saved. The one you just entered was not applied.'
      )
    } finally {
      release()
    }
    expect(await screen.findByRole('button', { name: /^sign in$/i })).toBeInTheDocument()
  })

  it('keeps the saved status node through failed cleanup and its retry', async () => {
    let cleanupAttempts = 0
    let releaseRetry = () => {}
    const heldRetry = new Promise<void>((resolve) => {
      releaseRetry = resolve
    })
    server.use(
      http.get(LOGOUT_UPDATE, async () => {
        cleanupAttempts += 1
        if (cleanupAttempts === 1) return new HttpResponse(null, { status: 500 })
        await heldRetry
        return new HttpResponse(null, { status: 500 })
      })
    )
    const view = await reachPassword()
    const regions = captureEmptyStatuses()
    const notice = 'Password set.'

    try {
      await setPassword(view.user, CLEANUP_RETRY_PASSWORD)
      const firstAlert = await screen.findByRole('alert')
      expect(firstAlert).toHaveTextContent(/sign-out could not be verified/i)
      const retry = await screen.findByRole('button', { name: /retry cleanup/i })
      expect(regions.saved).toHaveTextContent(notice)
      expect(regions.saved).toBeInTheDocument()

      await view.user.click(retry)

      await waitFor(() => expect(regions.progress).toHaveTextContent(progress))
      expect(regions.saved).toHaveTextContent(notice)
      expect(regions.saved).toBeInTheDocument()
      expect(firstAlert).not.toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()

      releaseRetry()

      const secondAlert = await screen.findByRole('alert')
      expect(secondAlert).toHaveTextContent(/sign-out could not be verified/i)
      expect(secondAlert).not.toBe(firstAlert)
      expect(regions.saved).toHaveTextContent(notice)
      expect(regions.saved).toBeInTheDocument()
      expect(cleanupAttempts).toBe(2)
    } finally {
      releaseRetry()
    }
  })

  it('keeps Retry cleanup focused and announces each further failure', async () => {
    let attempts = 0
    server.use(
      http.get(LOGOUT_UPDATE, () => {
        attempts += 1
        return new HttpResponse(null, { status: 500 })
      })
    )
    const view = await reachPassword()
    await setPassword(view.user, CLEANUP_RETRY_PASSWORD)
    const retry = await screen.findByRole('button', { name: /retry cleanup/i })
    const first = await screen.findByRole('alert')

    await view.user.click(retry)

    await waitFor(() => expect(attempts).toBe(2))
    await waitFor(() => expect(retry).toHaveAttribute('aria-disabled', 'false'))
    expect(retry).toBeInTheDocument()
    expect(retry).toHaveFocus()
    // Cleared and written again, not left standing.
    expect(first).not.toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(/could not be verified/i)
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

    setSelectedOrganization('org-original')
    const view = renderOryActivation(`/settings?flow=${SETTINGS_ID}`)
    expect(await screen.findByRole('heading', { name: 'Password saved' })).toBeInTheDocument()
    const signOut = await screen.findByRole('button', { name: /sign out and go to sign in/i })
    const before = getOryMockCounts()
    setMockSession(
      makeSession(
        'invitee@example.test',
        'synthetic-replacement-recovery-session',
        'synthetic-identity-789',
        'code_recovery'
      )
    )

    await view.user.click(signOut)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(
      'Your password was saved. Your sign-in changed during activation. We left the current session and organization selection intact. Sign in with your new password.'
    )
    expect(alert).not.toHaveTextContent(/open a new invitation/i)
    expect(screen.getByRole('link', { name: /go to sign in/i })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Password saved' })).toBeInTheDocument()
    expect(getOryMockCounts()).toMatchObject({
      logoutFlowCreations: before.logoutFlowCreations,
      logoutCompletionRequests: before.logoutCompletionRequests,
    })
    expect(getSelectedOrganization()).toBe('org-original')
  })
})
