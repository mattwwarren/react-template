import { expect, type Page, test } from '@playwright/test'
import {
  expectNoHorizontalOverflow,
  inspect,
  RECOVERY_FLOW_ID,
  SETTINGS_FLOW_ID,
  SYNTHETIC,
  tabTo,
  trackOryRequests,
  typeAt,
  VIEWPORTS,
} from './support/ory'

const SESSION_READ_FAILURE_CODE = '000001'
const REPLACEMENT_FLOW_CREATE_FAILURE_PASSWORD = 'synthetic-activation-password-csrf-create-failure'

// Acceptance: a rejected code or password moves focus to the message, every time, and can be corrected.
// Acceptance: a used or expired invitation says to ask for a new one and offers the way back.
// Acceptance: cleanup progress stays separate from a destructive sign-out error, and retry writes no second password.
// Acceptance: a failed sign-out can be retried; a reload after the save signs out only on request.
// Acceptance: a direct or unauthorized /settings visit never offers the password form.
// Acceptance: a failed load or session check is retried from the keyboard.
// Acceptance: session verification after code redemption retries the settings read without redeeming again.
// Acceptance: after a retried settings load, a refused password write replaces the load and sign-out alerts without another logout request.
// Acceptance: an out-of-date or unconfirmed write says so, and can be submitted again.
// Acceptance: a temporary replacement-flow creation failure retries creation, then asks for one explicit new password submit.
// Acceptance: a refused write leaves no form and one way out.
// Acceptance: going back after activation offers no password or code form and no dashboard.
// Acceptance: a sign-out that fails beside a failed load leaves both actions distinct and writes nothing.
// Acceptance: a sign-in changed after a confirmed save still heads the screen with the saved password.
// Acceptance: a password saved by an earlier attempt is said so, even when sign-out then fails.

async function submitValue(page: Page, label: RegExp, value: string, button: RegExp) {
  await typeAt(page, page.getByLabel(label), value)
  await tabTo(page, page.getByRole('button', { name: button }))
  await page.keyboard.press('Enter')
}

async function reachPassword(page: Page) {
  await page.goto(`/recovery?flow=${RECOVERY_FLOW_ID}`)
  await submitValue(page, /recovery code/i, SYNTHETIC.recoveryCode, /continue/i)
  await expect(page.getByLabel(/^password$/i)).toBeVisible()
}

for (const { size, width, height } of VIEWPORTS) {
  test.describe(`activation states at ${size} width`, () => {
    test.use({ viewport: { width, height } })

    test('a wrong code is focused on each rejection', async ({ page }, testInfo) => {
      await page.goto(`/recovery?flow=${RECOVERY_FLOW_ID}`)
      const alert = page.getByRole('alert').filter({ hasText: /recovery code is invalid/i })
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await submitValue(page, /recovery code/i, SYNTHETIC.wrongRecoveryCode, /continue/i)
        await expect(alert).toBeFocused()
      }
      await inspect(page, testInfo, `activation-code-rejected-${size}`)
    })

    test('native code pattern blocks whitespace before submission', async ({ page }) => {
      const requests = trackOryRequests(page)
      await page.goto(`/recovery?flow=${RECOVERY_FLOW_ID}`)
      const code = page.getByLabel(/recovery code/i)
      await code.fill('      ')
      await expect
        .poll(() => code.evaluate((input: HTMLInputElement) => input.validity.patternMismatch))
        .toBe(true)
      await page.getByRole('button', { name: /continue/i }).click()
      expect(requests.recoverySubmissions).toBe(0)
    })

    test('a used code is a dead end with a way back', async ({ page }, testInfo) => {
      await page.goto(`/recovery?flow=${RECOVERY_FLOW_ID}`)
      await submitValue(page, /recovery code/i, SYNTHETIC.usedRecoveryCode, /continue/i)
      await expect(page.getByRole('alert')).toContainText(/ask the operator for a new invitation/i)
      await expect(page.getByRole('button', { name: /continue/i })).toHaveCount(0)
      await expect(page.getByRole('link', { name: /return to sign in/i })).toBeVisible()
      await expectNoHorizontalOverflow(page)
      await inspect(page, testInfo, `activation-code-used-${size}`)
    })

    test('an expired invitation says so', async ({ page }, testInfo) => {
      await page.goto('/recovery?flow=synthetic-expired-flow')
      await expect(page.getByRole('alert')).toContainText(/invalid, expired or already used/i)
      await expect(page.getByRole('link', { name: /return to sign in/i })).toBeVisible()
      await inspect(page, testInfo, `activation-expired-${size}`)
    })

    test('a rejected password is focused and then corrected', async ({ page }, testInfo) => {
      const requests = trackOryRequests(page)
      await reachPassword(page)
      const alert = page.getByRole('alert').filter({ hasText: /stronger password/i })
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await submitValue(
          page,
          /^password$/i,
          SYNTHETIC.rejectedActivationPassword,
          /set password/i
        )
        await expect(alert).toBeFocused()
      }
      await inspect(page, testInfo, `activation-password-rejected-${size}`)
      await submitValue(page, /^password$/i, SYNTHETIC.activationPassword, /set password/i)
      await expect(
        page
          .getByRole('status')
          .filter({ hasText: 'Password set. Sign in with your new password.' })
      ).toBeVisible()
      await expect.poll(() => requests.settingsSubmissions).toBe(3)
    })

    test('a failed sign-out is retried without a second password write', async ({
      page,
    }, testInfo) => {
      const requests = trackOryRequests(page)
      await reachPassword(page)
      await submitValue(
        page,
        /^password$/i,
        SYNTHETIC.activationPasswordCleanupRetry,
        /set password/i
      )
      const retry = page.getByRole('button', { name: /retry cleanup/i })
      await expect(retry).toBeVisible()
      await expect(page.getByRole('status').filter({ hasText: 'Password set.' })).toHaveText(
        'Password set.'
      )
      await expect(page.getByRole('alert')).toHaveText(
        'Sign-out could not be verified. Select Retry cleanup to try signing out again.'
      )
      await expectNoHorizontalOverflow(page)
      await inspect(page, testInfo, `activation-cleanup-failed-${size}`)
      await tabTo(page, retry)
      await page.keyboard.press('Enter')
      await expect(page).toHaveURL('/login')
      expect(requests.settingsSubmissions).toBe(1)
    })

    test('a reload after the save signs out only on request', async ({ page }, testInfo) => {
      const requests = trackOryRequests(page)
      await reachPassword(page)
      await submitValue(
        page,
        /^password$/i,
        SYNTHETIC.activationPasswordCleanupRetry,
        /set password/i
      )
      await expect(page.getByRole('button', { name: /retry cleanup/i })).toBeVisible()
      await page.reload()
      await expect(
        page.getByRole('status').filter({ hasText: /your password was saved/i })
      ).toBeVisible()
      await expect(page.getByRole('alert')).toHaveCount(0)
      await expect(page.getByRole('heading', { name: 'Password saved' })).toBeVisible()
      await expect(page.getByRole('link', { name: /sign in/i })).toHaveCount(0)
      const signOut = page.getByRole('button', { name: /sign out and go to sign in/i })
      await expect(signOut).toBeVisible()
      await inspect(page, testInfo, `activation-reloaded-${size}`)
      await tabTo(page, signOut)
      await page.keyboard.press('Enter')
      await expect(page).toHaveURL('/login')
      await expect(page.getByRole('heading', { name: /sign in/i })).toBeVisible()
      await expect(page.getByRole('heading', { name: /dashboard/i })).toHaveCount(0)
      expect(requests.settingsSubmissions).toBe(1)
    })

    test('direct and unauthorized settings visits offer no password form', async ({
      page,
    }, testInfo) => {
      await page.goto('/settings')
      await expect(page.getByRole('alert')).toContainText(/use the invitation link/i)
      await inspect(page, testInfo, `activation-settings-direct-${size}`)
      await page.goto(`/settings?flow=${SETTINGS_FLOW_ID}`)
      await expect(page.getByRole('alert')).toContainText(/invitation session has ended/i)
      await expect(page.getByLabel(/^password$/i)).toHaveCount(0)
      await inspect(page, testInfo, `activation-settings-unauthorized-${size}`)
    })

    test('a failed load is retried', async ({ page }, testInfo) => {
      await page.goto('/recovery?flow=synthetic-flaky-recovery-flow')
      const again = page.getByRole('button', { name: /try again/i })
      await expect(again).toBeVisible()
      await inspect(page, testInfo, `activation-load-failed-${size}`)
      await tabTo(page, again)
      await page.keyboard.press('Enter')
      await expect(page.getByLabel(/recovery code/i)).toBeVisible()
    })

    test('a failed session verification keeps the settings flow for read retry', async ({
      page,
    }, testInfo) => {
      const requests = trackOryRequests(page)
      await page.goto(`/recovery?flow=${RECOVERY_FLOW_ID}`)
      await submitValue(page, /recovery code/i, SESSION_READ_FAILURE_CODE, /continue/i)

      await expect(page).toHaveURL(`/settings?flow=${SETTINGS_FLOW_ID}`)
      await expect(page.getByRole('alert')).toHaveText(
        'We could not load your invitation details. Select Try again to reload them.'
      )
      await expect(page.getByLabel(/^password$/i)).toHaveCount(0)
      const retry = page.getByRole('button', { name: /^try again$/i })
      await expect(retry).toBeVisible()
      await inspect(page, testInfo, `activation-settings-session-read-failed-${size}`)

      const signOut = page.getByRole('button', { name: /sign out and go to sign in/i })
      await tabTo(page, signOut)
      await page.keyboard.press('Enter')
      await expect(page.getByRole('alert')).toHaveText([
        'We could not load your invitation details. Select Try again to reload them.',
        'Sign-out could not be verified. Select Sign out and go to sign in to try signing out again.',
      ])
      const logoutAttempts = requests.logoutCompletions
      expect(logoutAttempts).toBe(1)
      await expect(page.getByRole('heading', { name: 'Set your password' })).toBeVisible()
      await expect(signOut).toBeFocused()
      await expect(retry).toBeVisible()
      expect(requests.recoverySubmissions).toBe(1)
      expect(requests.settingsSubmissions).toBe(0)
      await expectNoHorizontalOverflow(page)
      await inspect(page, testInfo, `activation-load-and-sign-out-failed-${size}`)

      await tabTo(page, retry, 'Shift+Tab')
      await page.keyboard.press('Enter')

      await expect(page.getByLabel(/^password$/i)).toBeVisible()
      expect(requests.recoverySubmissions).toBe(1)
      expect(requests.settingsFlowRequests).toBe(2)

      await submitValue(page, /^password$/i, SYNTHETIC.activationPasswordDead, /set password/i)
      await expect(page.getByRole('alert')).toHaveText([
        'Your password was not changed and this form can no longer be used. Ask the operator for a new invitation.',
      ])
      await expect(page.getByRole('button', { name: /sign out and go to sign in/i })).toBeVisible()
      await expect(page.getByRole('alert')).toHaveCount(1)
      expect(requests.recoverySubmissions).toBe(1)
      expect(requests.settingsSubmissions).toBe(1)
      expect(requests.logoutCompletions).toBe(logoutAttempts)
      await expectNoHorizontalOverflow(page)
      await inspect(page, testInfo, `activation-session-retry-then-refusal-${size}`)
    })

    test('a temporary replacement-flow creation failure retries without replaying the password', async ({
      page,
    }, testInfo) => {
      const requests = trackOryRequests(page)
      await reachPassword(page)
      await submitValue(
        page,
        /^password$/i,
        REPLACEMENT_FLOW_CREATE_FAILURE_PASSWORD,
        /set password/i
      )

      await expect(page.getByRole('alert')).toHaveText(
        'Your password was not changed. We could not load a new password form. Select Retry loading password form to try again.'
      )
      await expect(page.getByLabel(/^password$/i)).toHaveCount(0)
      const retry = page.getByRole('button', { name: 'Retry loading password form' })
      await expect(retry).toBeVisible()
      await inspect(page, testInfo, `activation-replacement-create-failed-${size}`)
      await tabTo(page, retry)
      await page.keyboard.press('Enter')

      const notice = page.getByText(
        'Nothing was changed because the form was out of date. Enter your new password again.'
      )
      await expect(notice).toBeFocused()
      await expect(page.getByLabel(/^password$/i)).toHaveValue('')
      await expect(requests.settingsSubmissions).toBe(1)
      await inspect(page, testInfo, `activation-replacement-form-ready-${size}`)
      await submitValue(page, /^password$/i, SYNTHETIC.activationPassword, /set password/i)
      await expect(page).toHaveURL('/login')
      expect(requests.settingsSubmissions).toBe(2)
    })

    for (const [state, password, notice] of [
      ['csrf-restart', SYNTHETIC.activationPasswordCsrfRotated, /nothing was changed/i],
      ['unconfirmed', SYNTHETIC.activationPasswordLost, /could not confirm whether/i],
    ] as const) {
      test(`a ${state} write is announced and submitted again`, async ({ page }, testInfo) => {
        await reachPassword(page)
        await submitValue(page, /^password$/i, password, /set password/i)
        await expect(page.getByText(notice)).toBeFocused()
        await expect(page.getByLabel(/^password$/i)).toHaveValue('')
        await inspect(page, testInfo, `activation-${state}-${size}`)
        await submitValue(page, /^password$/i, SYNTHETIC.activationPassword, /set password/i)
        await expect(page).toHaveURL('/login')
      })
    }

    test('a refused write leaves only the way out', async ({ page }, testInfo) => {
      await reachPassword(page)
      await submitValue(page, /^password$/i, SYNTHETIC.activationPasswordDead, /set password/i)
      await expect(page.getByRole('alert')).toContainText(/password was not changed/i)
      await expect(page.getByLabel(/^password$/i)).toHaveCount(0)
      const signOut = page.getByRole('button', { name: /sign out and go to sign in/i })
      await expect(signOut).toBeVisible()
      await inspect(page, testInfo, `activation-write-refused-${size}`)
      await tabTo(page, signOut)
      await page.keyboard.press('Enter')
      await expect(page).toHaveURL('/login')
    })

    test('a failed session check on a dead form is repeated', async ({ page }, testInfo) => {
      await reachPassword(page)
      await submitValue(
        page,
        /^password$/i,
        SYNTHETIC.activationPasswordDeadUnchecked,
        /set password/i
      )
      const check = page.getByRole('button', { name: /check again/i })
      await expect(check).toBeVisible()
      await inspect(page, testInfo, `activation-check-failed-${size}`)
      await tabTo(page, check)
      await page.keyboard.press('Enter')
      await expect(page.getByRole('button', { name: /sign out and go to sign in/i })).toBeVisible()
    })

    test('an earlier saved password stays explained through a failed sign-out', async ({
      page,
    }, testInfo) => {
      await reachPassword(page)
      await submitValue(
        page,
        /^password$/i,
        SYNTHETIC.activationPasswordLandedLost,
        /set password/i
      )
      await expect(page.getByText(/could not confirm whether/i)).toBeFocused()
      await submitValue(
        page,
        /^password$/i,
        SYNTHETIC.activationPasswordReplacement,
        /set password/i
      )
      const retry = page.getByRole('button', { name: /retry cleanup/i })
      await expect(retry).toBeVisible()
      await expect(
        page.getByRole('status').filter({ hasText: /earlier attempt was saved.*not applied/i })
      ).toBeVisible()
      await expectNoHorizontalOverflow(page)
      await inspect(page, testInfo, `activation-saved-earlier-cleanup-failed-${size}`)
      await tabTo(page, retry)
      await page.keyboard.press('Enter')
      await expect(page).toHaveURL('/login')
      await expect(page.getByText(/sign in with the earlier password/i)).toBeVisible()
    })

    test('a sign-in replaced after the save keeps the password reported as saved', async ({
      page,
    }, testInfo) => {
      await reachPassword(page)
      await submitValue(
        page,
        /^password$/i,
        SYNTHETIC.activationPasswordReplacement,
        /set password/i
      )
      await expect(page.getByRole('heading', { name: 'Password saved' })).toBeVisible()
      await expect(page.getByRole('alert')).toHaveText(
        'Your password was saved. Your sign-in changed during activation. We left the current session and organization selection intact. Sign in with your new password.'
      )
      await expect(page.getByRole('link', { name: /go to sign in/i })).toBeVisible()
      await expectNoHorizontalOverflow(page)
      await inspect(page, testInfo, `activation-saved-session-changed-${size}`)
    })

    test('going back after activation offers nothing to resubmit', async ({ page }, testInfo) => {
      const requests = trackOryRequests(page)
      await page.goto('/login')
      await expect(page.getByRole('heading', { name: /sign in/i })).toBeVisible()
      await reachPassword(page)
      await submitValue(page, /^password$/i, SYNTHETIC.activationPassword, /set password/i)
      await expect(page).toHaveURL('/login')
      await page.goBack()
      await expect(page.getByRole('heading', { name: /sign in/i })).toBeVisible()
      await expect(page.getByRole('button', { name: /set password|continue/i })).toHaveCount(0)
      await expect(page.getByLabel(/recovery code/i)).toHaveCount(0)
      await expect(page.getByRole('heading', { name: /dashboard/i })).toHaveCount(0)
      await inspect(page, testInfo, `activation-back-${size}`)
      expect(requests.settingsSubmissions).toBe(1)
    })
  })
}
