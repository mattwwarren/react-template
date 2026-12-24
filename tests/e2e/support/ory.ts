import { expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import { assertAccessible } from './axe.mjs'

export const SYNTHETIC = {
  loginEmail: 'login.person@example.test',
  loginPassword: 'Synthetic-login-password-9472',
  rejectedPassword: 'wrong-password',
  loginCsrfInitial: 'synthetic-login-csrf-initial-11',
  loginCsrfReplacement: 'synthetic-login-csrf-replacement-22',
  registrationEmail: 'new.person@example.test',
  registrationPassword: 'Synthetic-registration-password-5831',
  registrationCsrfInitial: 'synthetic-registration-csrf-initial-33',
  registrationCsrfReplacement: 'synthetic-registration-csrf-replacement-44',
  ambiguousRegistrationEmail: 'ambiguous.person@example.test',
  serverErrorEmail: 'server-error@example.test',
  unverifiedEmail: 'unverified.person@example.test',
  disabledEmail: 'disabled.person@example.test',
  recoveryCode: '123456',
  wrongRecoveryCode: '000000',
  usedRecoveryCode: '999999',
  rejectedActivationPassword: 'synthetic-rejected-password',
  recoveryLink: 'synthetic-link-token',
  activationPassword: 'Synthetic-activation-password-6127',
  activationPasswordReplacement: 'Synthetic-activation-password-7182',
  activationPasswordCleanupRetry: 'Synthetic-activation-password-cleanup-4412',
  settingsCsrf: 'synthetic-settings-csrf-333',
  activationPasswordCsrfRotated: 'Synthetic-activation-password-csrf-5503',
  activationPasswordLost: 'Synthetic-activation-password-lost-6614',
  activationPasswordDead: 'Synthetic-activation-password-dead-7725',
  activationPasswordDeadUnchecked: 'Synthetic-activation-password-unchecked-8836',
  activationPasswordLandedLost: 'Synthetic-activation-password-landed-9947',
}

export const RECOVERY_FLOW_ID = 'synthetic-recovery-flow-123'
export const SETTINGS_FLOW_ID = 'synthetic-settings-flow-456'

export const VIEWPORTS = [
  { size: 'desktop', width: 1280, height: 720 },
  { size: 'phone', width: 390, height: 844 },
]

export function attachConsoleCapture(page: Page) {
  const entries: string[] = []
  const pending = new Set<Promise<void>>()

  page.on('console', (message) => {
    const task = (async () => {
      const args = await Promise.all(
        message.args().map(async (handle) => {
          try {
            return await handle.jsonValue()
          } catch {
            return '[unserializable console argument]'
          }
        })
      )
      entries.push(`${message.type()} ${message.text()} ${JSON.stringify(args)}`)
    })()
    pending.add(task)
    void task.then(
      () => pending.delete(task),
      () => pending.delete(task)
    )
  })

  return {
    async flush() {
      await Promise.all([...pending])
    },
    contains(value: string) {
      return entries.some((entry) => entry.includes(value))
    },
    hasSyntheticValue() {
      return Object.values(SYNTHETIC).some((value) =>
        entries.some((entry) => entry.includes(value))
      )
    },
    hasOryMswGroup() {
      return entries.some(
        (entry) =>
          entry.includes('/api/__ory/') &&
          (entry.toLowerCase().includes('request') || entry.toLowerCase().includes('response'))
      )
    },
  }
}

export function trackOryRequests(page: Page) {
  const evidence = {
    sessionChecks: 0,
    loginIdentifier: false,
    loginPassword: false,
    loginCsrf: new Set<string>(),
    registrationEmail: false,
    registrationPassword: false,
    registrationCsrf: new Set<string>(),
    loginFlowRequests: 0,
    registrationFlowRequests: 0,
    recoveryFlowRequests: 0,
    recoverySubmissions: 0,
    recoveryCode: false,
    recoveryCsrf: false,
    settingsFlowRequests: 0,
    settingsSubmissions: 0,
    settingsPassword: false,
    settingsCsrf: false,
    logoutFlowCreates: 0,
    logoutCompletions: 0,
  }

  page.on('request', (request) => {
    const url = new URL(request.url())
    if (!url.pathname.startsWith('/api/__ory/')) return

    if (url.pathname === '/api/__ory/sessions/whoami') evidence.sessionChecks += 1
    if (url.pathname.includes('/self-service/login')) evidence.loginFlowRequests += 1
    if (url.pathname.includes('/self-service/registration')) evidence.registrationFlowRequests += 1
    if (url.pathname.includes('/self-service/recovery')) evidence.recoveryFlowRequests += 1
    if (url.pathname.includes('/self-service/settings')) evidence.settingsFlowRequests += 1
    if (url.pathname.endsWith('/self-service/logout/browser')) evidence.logoutFlowCreates += 1
    if (url.pathname.endsWith('/self-service/logout')) evidence.logoutCompletions += 1
    if (request.method() !== 'POST') return

    const body = request.postData() ?? ''
    if (url.pathname.includes('/self-service/login')) {
      evidence.loginIdentifier ||=
        body.includes(SYNTHETIC.loginEmail) || body.includes(SYNTHETIC.disabledEmail)
      evidence.loginPassword ||=
        body.includes(SYNTHETIC.loginPassword) || body.includes(SYNTHETIC.activationPassword)
      if (body.includes(SYNTHETIC.loginCsrfInitial)) evidence.loginCsrf.add('initial')
      if (body.includes(SYNTHETIC.loginCsrfReplacement)) evidence.loginCsrf.add('replacement')
    }
    if (url.pathname.includes('/self-service/registration')) {
      evidence.registrationEmail ||= body.includes(SYNTHETIC.registrationEmail)
      evidence.registrationPassword ||= body.includes(SYNTHETIC.registrationPassword)
      if (body.includes(SYNTHETIC.registrationCsrfInitial)) evidence.registrationCsrf.add('initial')
      if (body.includes(SYNTHETIC.registrationCsrfReplacement)) {
        evidence.registrationCsrf.add('replacement')
      }
    }
    if (url.pathname.includes('/self-service/recovery')) {
      evidence.recoverySubmissions += 1
      evidence.recoveryCode ||= body.includes(SYNTHETIC.recoveryCode)
      evidence.recoveryCsrf ||= body.includes('csrf_token')
    }
    if (url.pathname.includes('/self-service/settings')) {
      evidence.settingsSubmissions += 1
      evidence.settingsPassword ||= body.includes(SYNTHETIC.activationPassword)
      evidence.settingsPassword ||= body.includes(SYNTHETIC.activationPasswordReplacement)
      evidence.settingsCsrf ||= body.includes(SYNTHETIC.settingsCsrf)
    }
  })

  return evidence
}

export async function saveScreenshot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true })
}

export async function inspect(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await assertAccessible(page, `ory-${name}`)
  await saveScreenshot(page, testInfo, name)
}

/** Neither the page nor the card may scroll or clip sideways. */
export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflowing = await page.evaluate(() => {
    const card = document.querySelector('main > div')
    if (!card) return ['missing card']
    const edge = card.getBoundingClientRect().right
    const clipped = [...card.querySelectorAll('*')]
      .filter((element) => element.getBoundingClientRect().right > edge + 1)
      .map((element) => element.tagName)
    const root = document.documentElement
    return root.scrollWidth > root.clientWidth ? [...clipped, 'page'] : clipped
  })
  expect(overflowing, 'elements wider than the card').toEqual([])
}

/** Moves focus with the Tab key only, as a keyboard user would. */
export async function tabTo(page: Page, target: Locator, key = 'Tab'): Promise<void> {
  for (let presses = 0; presses < 12; presses += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press(key)
  }
  await expect(target).toBeFocused()
}

export async function typeAt(page: Page, target: Locator, value: string): Promise<void> {
  await tabTo(page, target)
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type(value)
}

export async function submitByKeyboard(
  page: Page,
  email: string,
  password: string,
  button: RegExp
): Promise<void> {
  await typeAt(page, page.getByLabel(/e[-\s]?mail/i), email)
  await typeAt(page, page.getByLabel(/password/i), password)
  await tabTo(page, page.getByRole('button', { name: button }))
  await page.keyboard.press('Enter')
}
