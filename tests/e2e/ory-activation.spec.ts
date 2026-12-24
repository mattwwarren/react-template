import { expect, test } from '@playwright/test'
import {
  attachConsoleCapture,
  inspect,
  RECOVERY_FLOW_ID,
  SETTINGS_FLOW_ID,
  SYNTHETIC,
  tabTo,
  trackOryRequests,
  typeAt,
  VIEWPORTS,
} from './support/ory'

// Acceptance: an operator-issued code opens a minimal challenge, sets a password, cleans its temporary session and returns to fresh sign-in.
// Acceptance: replacement sessions keep their organization selection and never receive an activation logout.
// Acceptance: browser diagnostics do not expose synthetic invitation, password, CSRF, or MSW request data.
for (const { size, width, height } of VIEWPORTS) {
  test(`activation code completes a fresh sign-in at ${size} width`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height })
    const consoleCapture = attachConsoleCapture(page)
    const requests = trackOryRequests(page)
    await page.goto(`/recovery?flow=${RECOVERY_FLOW_ID}`)
    await expect(page.getByRole('heading', { name: /redeem invitation/i })).toBeVisible()
    await expect(page.getByLabel(/recovery code/i)).toBeVisible()
    await inspect(page, testInfo, `activation-recovery-ready-${size}`)

    await typeAt(page, page.getByLabel(/recovery code/i), SYNTHETIC.recoveryCode)
    await tabTo(page, page.getByRole('button', { name: /continue/i }))
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: /set your password/i })).toBeVisible()
    await expect(page.getByLabel(/^password$/i)).toBeVisible()
    await inspect(page, testInfo, `activation-password-ready-${size}`)
    expect(requests.recoverySubmissions).toBe(1)
    expect(requests.recoveryCode).toBe(true)
    expect(requests.recoveryCsrf).toBe(false)
    expect(requests.registrationFlowRequests).toBe(0)

    await typeAt(page, page.getByLabel(/^password$/i), SYNTHETIC.activationPassword)
    await tabTo(page, page.getByRole('button', { name: /set password/i }))
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: /sign in/i })).toBeVisible()
    await expect.poll(() => requests.settingsSubmissions).toBe(1)
    await expect.poll(() => requests.logoutFlowCreates).toBe(1)
    await expect.poll(() => requests.logoutCompletions).toBe(1)
    expect(requests.settingsPassword).toBe(true)
    expect(requests.settingsCsrf).toBe(true)
    expect(requests.registrationFlowRequests).toBe(0)
    await expect(
      page.getByRole('status').filter({ hasText: 'Password set. Sign in with your new password.' })
    ).toBeVisible()
    await inspect(page, testInfo, `activation-cleanup-complete-${size}`)

    await page.getByLabel(/e[-\s]?mail/i).fill('invitee@example.test')
    await page.getByLabel(/password/i).fill(SYNTHETIC.activationPassword)
    await page.getByRole('button', { name: /^sign in$/i }).click()
    await expect(page).toHaveURL('/')
    await expect(page.getByRole('heading', { name: /dashboard/i })).toBeVisible()
    expect(requests.loginPassword).toBe(true)
    await consoleCapture.flush()
    expect(consoleCapture.hasSyntheticValue()).toBe(false)
    expect(consoleCapture.hasOryMswGroup()).toBe(false)
  })

  test(`replacement session stops activation cleanup at ${size} width`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height })
    await page.addInitScript(() => localStorage.setItem('selectedOrganizationId', 'org-original'))
    const consoleCapture = attachConsoleCapture(page)
    const requests = trackOryRequests(page)
    await page.goto(`/recovery?flow=${RECOVERY_FLOW_ID}`)
    await typeAt(page, page.getByLabel(/recovery code/i), SYNTHETIC.recoveryCode)
    await tabTo(page, page.getByRole('button', { name: /continue/i }))
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: /set your password/i })).toBeVisible()

    await typeAt(page, page.getByLabel(/^password$/i), SYNTHETIC.activationPasswordReplacement)
    await tabTo(page, page.getByRole('button', { name: /set password/i }))
    await page.keyboard.press('Enter')
    await expect(page.getByRole('alert')).toContainText(/sign-in changed during activation/i)
    await expect(page).toHaveURL(new RegExp(`/settings\\?flow=${SETTINGS_FLOW_ID}`))
    await expect.poll(() => requests.settingsSubmissions).toBe(1)
    expect(requests.logoutFlowCreates).toBe(0)
    expect(requests.logoutCompletions).toBe(0)
    expect(await page.evaluate(() => localStorage.getItem('selectedOrganizationId'))).toBe(
      'org-original'
    )
    await inspect(page, testInfo, `activation-session-replaced-${size}`)
    await consoleCapture.flush()
    expect(consoleCapture.hasSyntheticValue()).toBe(false)
    expect(consoleCapture.hasOryMswGroup()).toBe(false)
  })
}

test('issued recovery link continues through the local settings screen', async ({
  page,
}, testInfo) => {
  const consoleCapture = attachConsoleCapture(page)
  const requests = trackOryRequests(page)
  await page.goto('/login')
  await expect(page.getByRole('heading', { name: /sign in/i })).toBeVisible()
  await page.evaluate(async () => navigator.serviceWorker.ready)
  const destination = await page.evaluate(
    async ({ flowId, token }) => {
      const response = await fetch(
        `/api/__ory/self-service/recovery?flow=${flowId}&token=${token}`,
        {
          credentials: 'include',
          redirect: 'follow',
        }
      )
      return new URL(response.url).pathname + new URL(response.url).search
    },
    { flowId: RECOVERY_FLOW_ID, token: SYNTHETIC.recoveryLink }
  )
  expect(destination).toBe(`/settings?flow=${SETTINGS_FLOW_ID}`)
  await page.evaluate((path) => {
    window.history.pushState(null, '', path)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, destination)
  await expect(page).toHaveURL(new RegExp(`/settings\\?flow=${SETTINGS_FLOW_ID}`))
  await expect(page.getByLabel(/^password$/i)).toBeVisible()
  await inspect(page, testInfo, 'activation-link-password-ready')
  expect(requests.recoverySubmissions).toBe(0)
  expect(requests.settingsFlowRequests).toBeGreaterThan(0)
  await consoleCapture.flush()
  expect(consoleCapture.hasSyntheticValue()).toBe(false)
  expect(consoleCapture.hasOryMswGroup()).toBe(false)
})
