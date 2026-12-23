import { test as base, expect, type Page, type TestInfo } from '@playwright/test'
import { assertAccessible } from './support/axe.mjs'

// Acceptance: a signed-out user can open login or registration, follow server-provided fields,
// correct validation errors, resume or restart a flow, and reach a protected destination only
// after Kratos session verification. Hosted Ory stays outside this local-flow test mode.
// Acceptance: keyboard users can finish both flows at desktop and phone widths; synthetic
// passwords and CSRF values never reach browser console output, including MSW diagnostics.

const test = base.extend<{ signedIn: undefined }>({
  signedIn: [async (_fixtures, use) => use(undefined), { auto: true }],
})

const SYNTHETIC = {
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
}

function attachConsoleCapture(page: Page) {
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

function trackOryRequests(page: Page) {
  const evidence = {
    loginIdentifier: false,
    loginPassword: false,
    loginCsrf: new Set<string>(),
    registrationEmail: false,
    registrationPassword: false,
    registrationCsrf: new Set<string>(),
    loginFlowRequests: 0,
    registrationFlowRequests: 0,
  }

  page.on('request', (request) => {
    const url = new URL(request.url())
    if (!url.pathname.startsWith('/api/__ory/')) return

    if (url.pathname.includes('/self-service/login')) evidence.loginFlowRequests += 1
    if (url.pathname.includes('/self-service/registration')) evidence.registrationFlowRequests += 1
    if (request.method() !== 'POST') return

    const body = request.postData() ?? ''
    if (url.pathname.includes('/self-service/login')) {
      evidence.loginIdentifier ||= body.includes(SYNTHETIC.loginEmail)
      evidence.loginPassword ||= body.includes(SYNTHETIC.loginPassword)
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
  })

  return evidence
}

async function saveScreenshot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await page.screenshot({ path: testInfo.outputPath(`${name}.png`) })
}

test('login and registration handle correction, protected return, and private diagnostics', async ({
  page,
}, testInfo) => {
  const consoleCapture = attachConsoleCapture(page)
  const requests = trackOryRequests(page)

  await page.goto('/users')
  await expect(page).toHaveURL(/\/login$/)
  await saveScreenshot(page, testInfo, 'login-loading')

  // Regression probe proves nested structured console arguments are inspected as well as text.
  await page.evaluate(() =>
    console.info('safe capture probe', { nested: { marker: 'ory-capture-sentinel' } })
  )
  await expect.poll(() => consoleCapture.contains('ory-capture-sentinel')).toBe(true)

  await expect(page.getByRole('link', { name: /create account/i })).toBeVisible()
  await assertAccessible(page, 'ory-login-ready')
  await saveScreenshot(page, testInfo, 'login-ready')

  await page.keyboard.press('Tab')
  await saveScreenshot(page, testInfo, 'login-focused')
  await page.getByRole('link', { name: /create account/i }).press('Enter')
  await expect(page).toHaveURL(/\/registration$/)
  await expect(page.getByRole('heading', { name: /create account/i })).toBeVisible()
  await assertAccessible(page, 'ory-registration-ready')
  await saveScreenshot(page, testInfo, 'registration-ready')

  await page.getByRole('textbox', { name: /e[-\s]?mail/i }).fill('taken@example.test')
  await page.getByLabel(/password/i).fill(SYNTHETIC.registrationPassword)
  await page.getByRole('button', { name: /create account/i }).click()
  await expect(page.getByText(/account with the same identifier/i)).toBeVisible()
  await assertAccessible(page, 'ory-registration-validation')
  await saveScreenshot(page, testInfo, 'registration-validation-long-content')

  await page.getByRole('textbox', { name: /e[-\s]?mail/i }).fill(SYNTHETIC.registrationEmail)
  await page.getByLabel(/password/i).fill(SYNTHETIC.registrationPassword)
  await page.getByRole('button', { name: /create account/i }).click()
  await expect(page.getByRole('status')).toContainText(/account created/i)
  await expect(page.getByRole('link', { name: /sign in/i })).toBeVisible()
  await saveScreenshot(page, testInfo, 'registration-success')

  await page.getByRole('link', { name: /sign in/i }).click()
  await page.goto('/users')
  await expect(page).toHaveURL(/\/login$/)
  await page.getByLabel(/e[-\s]?mail/i).fill(SYNTHETIC.loginEmail)
  await page.getByLabel(/password/i).fill(SYNTHETIC.rejectedPassword)
  await page.getByRole('button', { name: /sign in/i }).click()
  await expect(page.getByText(/provided credentials are invalid/i)).toBeVisible()
  await assertAccessible(page, 'ory-login-validation')
  await saveScreenshot(page, testInfo, 'login-validation')

  await page.getByLabel(/e[-\s]?mail/i).fill(SYNTHETIC.loginEmail)
  await page.getByLabel(/password/i).fill(SYNTHETIC.loginPassword)
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL('/users')
  await page.setViewportSize({ width: 390, height: 844 })
  await assertAccessible(page, 'ory-login-phone-return')
  await saveScreenshot(page, testInfo, 'login-phone-return')

  await consoleCapture.flush()
  expect(requests.loginIdentifier, 'login identifier reached the Kratos update endpoint').toBe(true)
  expect(requests.loginPassword, 'login password reached the Kratos update endpoint').toBe(true)
  expect(requests.loginCsrf.has('initial'), 'initial login CSRF reached Kratos').toBe(true)
  expect(requests.loginCsrf.has('replacement'), 'replacement login CSRF reached Kratos').toBe(true)
  expect(requests.registrationEmail, 'registration email reached Kratos').toBe(true)
  expect(requests.registrationPassword, 'registration password reached Kratos').toBe(true)
  expect(requests.registrationCsrf.has('initial'), 'initial registration CSRF reached Kratos').toBe(
    true
  )
  expect(
    requests.registrationCsrf.has('replacement'),
    'replacement registration CSRF reached Kratos'
  ).toBe(true)
  expect(requests.loginFlowRequests, 'login flow endpoints were exercised').toBeGreaterThan(0)
  expect(
    requests.registrationFlowRequests,
    'registration flow endpoints were exercised'
  ).toBeGreaterThan(0)
  expect(consoleCapture.hasSyntheticValue(), 'synthetic credentials reached browser console').toBe(
    false
  )
  expect(consoleCapture.hasOryMswGroup(), 'MSW logged an Ory request or response').toBe(false)
})

test('resumes flow links and offers a restart for expired flows', async ({ page }, testInfo) => {
  attachConsoleCapture(page)
  await page.goto('/login?flow=ory-expired-flow')
  await expect(page.getByRole('heading', { name: /sign in/i })).toBeVisible()
  await expect(page.getByRole('alert')).toContainText(/expired/i)
  await assertAccessible(page, 'ory-login-expired')
  await saveScreenshot(page, testInfo, 'login-expired')

  await page.getByRole('button', { name: /start a new sign in/i }).click()
  await expect(page.getByLabel(/e[-\s]?mail/i)).toBeVisible()
  await saveScreenshot(page, testInfo, 'login-restarted')
})

test('treats an interrupted registration as unknown and offers sign-in recovery', async ({
  page,
}, testInfo) => {
  attachConsoleCapture(page)
  await page.goto('/registration')
  await expect(page.getByLabel(/e[-\s]?mail/i)).toBeVisible()
  await page.getByLabel(/e[-\s]?mail/i).fill(SYNTHETIC.ambiguousRegistrationEmail)
  await page.getByLabel(/password/i).fill(SYNTHETIC.registrationPassword)
  await page.getByRole('button', { name: /create account/i }).click()

  await expect(page.getByRole('alert')).toContainText(/could not confirm account creation/i)
  await expect(page.getByRole('link', { name: /sign in to check/i })).toBeVisible()
  await expect(page.getByRole('button', { name: /create account/i })).toHaveCount(0)
  await assertAccessible(page, 'ory-registration-unknown-outcome')
  await saveScreenshot(page, testInfo, 'registration-unknown-outcome')
})
