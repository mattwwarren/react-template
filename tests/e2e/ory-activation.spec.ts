import { expect, type Page, test } from '@playwright/test'
import {
  attachConsoleCapture,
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
const FORM_SIGN_OUT_FAILURE =
  'Sign-out could not be verified. You can continue setting your password.'

type BrowserLogoutHold = {
  waitForEntry(): Promise<void>
  release(): void
}

async function holdBrowserLogoutFailure(page: Page) {
  return page.evaluateHandle(async (modulePath): Promise<BrowserLogoutHold> => {
    const loadModule = (path: string) => import(path)
    const helper = (await loadModule(modulePath)) as {
      holdBrowserLogoutFailure: () => BrowserLogoutHold
    }
    return helper.holdBrowserLogoutFailure()
  }, '/tests/e2e/support/ory-logout.ts')
}

// Acceptance: an operator-issued code opens a minimal challenge, sets a password, cleans its temporary session and returns to fresh sign-in.
// Acceptance: replacement sessions keep their organization selection and never receive an activation logout.
// Acceptance: browser diagnostics do not expose synthetic invitation, password, CSRF, or MSW request data.
// Acceptance: a late manual sign-out failure is announced beside the loaded password form without losing focus or input.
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

  test(`late manual sign-out failure is announced on the password form at ${size} width`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height })
    const requests = trackOryRequests(page)
    await page.goto(`/recovery?flow=${RECOVERY_FLOW_ID}`)
    await expect(page.getByRole('heading', { name: /redeem invitation/i })).toBeVisible()
    const logoutHold = await holdBrowserLogoutFailure(page)

    try {
      await typeAt(page, page.getByLabel(/recovery code/i), SESSION_READ_FAILURE_CODE)
      await tabTo(page, page.getByRole('button', { name: /continue/i }))
      await page.keyboard.press('Enter')

      await expect(page).toHaveURL(`/settings?flow=${SETTINGS_FLOW_ID}`)
      await expect(page.getByRole('alert')).toHaveText(
        'We could not load your invitation details. Select Try again to reload them.'
      )
      const retry = page.getByRole('button', { name: /^try again$/i })
      const signOut = page.getByRole('button', { name: /sign out and go to sign in/i })
      await tabTo(page, signOut)
      await page.keyboard.press('Enter')
      await logoutHold.evaluate((hold) => hold.waitForEntry())

      await page.keyboard.press('Shift+Tab')
      await expect(retry).toBeFocused()
      await page.keyboard.press('Enter')

      const password = page.getByLabel(/^password$/i)
      await expect(password).toBeVisible()
      await typeAt(page, password, SYNTHETIC.rejectedActivationPassword)
      await expect(password).toBeFocused()
      await expect(password).toHaveValue(SYNTHETIC.rejectedActivationPassword)
      await expect(page.getByText(FORM_SIGN_OUT_FAILURE)).toHaveCount(0)
      const setPassword = page.getByRole('button', { name: /set password/i })

      await logoutHold.evaluate((hold) => hold.release())
      await expect(page.getByRole('alert')).toHaveCount(1)
      await expect(page.getByRole('alert')).toHaveText(FORM_SIGN_OUT_FAILURE)
      await expect(password).toBeFocused()
      await expect(password).toHaveValue(SYNTHETIC.rejectedActivationPassword)
      await expect(setPassword).toBeEnabled()
      expect(requests.recoverySubmissions).toBe(1)
      expect(requests.settingsFlowRequests).toBe(2)
      expect(requests.logoutCompletions).toBe(1)
      expect(requests.settingsSubmissions).toBe(0)
      await expectNoHorizontalOverflow(page)
      await inspect(page, testInfo, `activation-late-sign-out-failed-${size}`)

      // Reuse the activation rejection case from ory-activation-states.spec.ts.
      await tabTo(page, setPassword)
      await page.keyboard.press('Enter')
      await expect(page.getByRole('alert')).toHaveText(/stronger password/i)
      await expect(page.getByText(FORM_SIGN_OUT_FAILURE)).toHaveCount(0)
      expect(requests.settingsSubmissions).toBe(1)
      await expectNoHorizontalOverflow(page)
      await inspect(page, testInfo, `activation-late-sign-out-rejected-${size}`)
    } finally {
      await logoutHold.evaluate((hold) => hold.release())
      await logoutHold.dispose()
    }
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
