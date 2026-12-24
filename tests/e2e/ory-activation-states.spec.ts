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

// Acceptance: a rejected code or password moves focus to the message, every time, and can be corrected.
// Acceptance: a used or expired invitation says to ask for a new one and offers the way back.
// Acceptance: a failed sign-out can be retried; a reload after the save signs out only on request.
// Acceptance: a direct or unauthorized /settings visit never offers the password form.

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
      await expect(page.getByRole('alert')).toContainText(/could not verify this invitation/i)
      await expect(page.getByLabel(/^password$/i)).toHaveCount(0)
      await inspect(page, testInfo, `activation-settings-unauthorized-${size}`)
    })
  })
}
