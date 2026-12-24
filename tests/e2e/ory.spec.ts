import { expect, type Locator, type Page, type TestInfo, test } from '@playwright/test'
import { assertAccessible } from './support/axe.mjs'

// Acceptance: a signed-out user can open login or registration, follow server-provided fields,
// correct validation errors, resume or restart a flow, and reach a protected destination only
// after Kratos session verification. Hosted Ory stays outside this local-flow test mode.
// Acceptance: keyboard users can finish both flows at desktop and phone widths; synthetic
// passwords and CSRF values never reach browser console output, including MSW diagnostics.
// Acceptance: submitting while the device is offline says nothing was sent and keeps typed values.
// Acceptance: opening a flow while offline says the device is offline and can be retried.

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
  serverErrorEmail: 'server-error@example.test',
  unverifiedEmail: 'unverified.person@example.test',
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
    sessionChecks: 0,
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

    if (url.pathname === '/api/__ory/sessions/whoami') evidence.sessionChecks += 1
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
  await page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true })
}

async function inspect(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await assertAccessible(page, `ory-${name}`)
  await saveScreenshot(page, testInfo, name)
}

/** Neither the page nor the card may scroll or clip sideways. */
async function expectNoHorizontalOverflow(page: Page): Promise<void> {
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
async function tabTo(page: Page, target: Locator, key = 'Tab'): Promise<void> {
  for (let presses = 0; presses < 12; presses += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press(key)
  }
  await expect(target).toBeFocused()
}

async function typeAt(page: Page, target: Locator, value: string): Promise<void> {
  await tabTo(page, target)
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type(value)
}

async function submitByKeyboard(page: Page, email: string, password: string, button: RegExp) {
  await typeAt(page, page.getByLabel(/e[-\s]?mail/i), email)
  await typeAt(page, page.getByLabel(/password/i), password)
  await tabTo(page, page.getByRole('button', { name: button }))
  await page.keyboard.press('Enter')
}

const VIEWPORTS = [
  { size: 'desktop', width: 1280, height: 720 },
  { size: 'phone', width: 390, height: 844 },
]

for (const { size, width, height } of VIEWPORTS) {
  test(`registration and login by keyboard with private diagnostics at ${size} width`, async ({
    page,
  }, testInfo) => {
    // Two whole flows with a scan and a screenshot per state.
    test.slow()
    await page.setViewportSize({ width, height })
    const consoleCapture = attachConsoleCapture(page)
    const requests = trackOryRequests(page)

    await page.goto('/users')
    await expect(page).toHaveURL(/\/login$/)

    // Regression probe proves nested structured console arguments are inspected as well as text.
    await page.evaluate(() =>
      console.info('safe capture probe', { nested: { marker: 'ory-capture-sentinel' } })
    )
    await expect.poll(() => consoleCapture.contains('ory-capture-sentinel')).toBe(true)

    await expect(page.getByLabel(/e[-\s]?mail/i)).toBeVisible()
    await inspect(page, testInfo, `login-ready-${size}`)
    await tabTo(page, page.getByLabel(/e[-\s]?mail/i))
    await saveScreenshot(page, testInfo, `login-focused-${size}`)

    const crossLink = await page.getByRole('link', { name: /create account/i }).boundingBox()
    expect(crossLink?.height).toBeGreaterThanOrEqual(44)
    await page.getByRole('link', { name: /create account/i }).press('Enter')
    await expect(page).toHaveURL(/\/registration$/)
    await expect(page.getByLabel(/e[-\s]?mail/i)).toBeVisible()
    await inspect(page, testInfo, `registration-ready-${size}`)

    const create = /create account/i
    await submitByKeyboard(page, 'taken@example.test', SYNTHETIC.registrationPassword, create)
    await expect(page.getByRole('alert')).toContainText(/account with the same identifier/i)
    await expect(page.getByRole('alert')).toBeFocused()
    await inspect(page, testInfo, `registration-validation-${size}`)

    await submitByKeyboard(
      page,
      SYNTHETIC.registrationEmail,
      SYNTHETIC.registrationPassword,
      create
    )
    await expect(page.getByRole('status')).toContainText(/account created/i)
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
    await inspect(page, testInfo, `registration-success-${size}`)

    await page.getByRole('link', { name: /sign in/i }).press('Enter')
    await expect(page).toHaveURL(/\/login$/)
    const signIn = /^sign in$/i
    await submitByKeyboard(page, SYNTHETIC.loginEmail, SYNTHETIC.rejectedPassword, signIn)
    await expect(page.getByRole('alert')).toContainText(/provided credentials are invalid/i)
    await expect(page.getByRole('alert')).toBeFocused()
    await inspect(page, testInfo, `login-validation-${size}`)
    await page.evaluate(() => document.documentElement.classList.add('dark'))
    // Buttons transition their colours; scan the settled theme, not a frame in between.
    await page.evaluate(() => Promise.all(document.getAnimations().map((item) => item.finished)))
    await inspect(page, testInfo, `login-validation-dark-${size}`)
    await page.evaluate(() => document.documentElement.classList.remove('dark'))

    // The success path returns to the page first asked for, so start from it again.
    await page.goto('/users')
    await expect(page).toHaveURL(/\/login$/)
    await submitByKeyboard(page, SYNTHETIC.loginEmail, SYNTHETIC.rejectedPassword, signIn)
    await expect(page.getByRole('alert')).toContainText(/provided credentials are invalid/i)
    await submitByKeyboard(page, SYNTHETIC.loginEmail, SYNTHETIC.loginPassword, signIn)
    await expect(page).toHaveURL('/users')

    await consoleCapture.flush()
    expect(requests.loginIdentifier, 'login identifier reached Kratos').toBe(true)
    expect(requests.loginPassword, 'login password reached Kratos').toBe(true)
    expect([...requests.loginCsrf].sort(), 'both login CSRF values reached Kratos').toEqual([
      'initial',
      'replacement',
    ])
    expect(requests.registrationEmail, 'registration email reached Kratos').toBe(true)
    expect(requests.registrationPassword, 'registration password reached Kratos').toBe(true)
    expect(
      [...requests.registrationCsrf].sort(),
      'both registration CSRF values reached Kratos'
    ).toEqual(['initial', 'replacement'])
    expect(consoleCapture.hasSyntheticValue(), 'synthetic credentials reached console').toBe(false)
    expect(consoleCapture.hasOryMswGroup(), 'MSW logged an Ory request or response').toBe(false)
  })

  test(`loading, expiry and interrupted registration at ${size} width`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height })

    await page.goto('/login?flow=ory-slow-flow')
    // The first navigation also waits for the dev server to compile the app.
    await expect(page.getByRole('status')).toContainText(/loading sign-in options/i, {
      timeout: 20_000,
    })
    await inspect(page, testInfo, `login-loading-${size}`)

    await page.goto('/login?flow=ory-expired-flow')
    await expect(page.getByRole('alert')).toContainText(/expired/i)
    await inspect(page, testInfo, `login-expired-${size}`)
    await tabTo(page, page.getByRole('button', { name: /start a new sign in/i }))
    await page.keyboard.press('Enter')
    await expect(page.getByLabel(/e[-\s]?mail/i)).toBeVisible()
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused()

    await page.goto('/registration')
    await expect(page.getByLabel(/e[-\s]?mail/i)).toBeVisible()
    await submitByKeyboard(
      page,
      SYNTHETIC.ambiguousRegistrationEmail,
      SYNTHETIC.registrationPassword,
      /create account/i
    )
    await expect(page.getByRole('alert')).toContainText(/could not confirm account creation/i)
    await expect(page.getByRole('button', { name: /create account/i })).toHaveCount(0)
    await inspect(page, testInfo, `registration-unknown-outcome-${size}`)

    await page.getByRole('link', { name: /sign in to check/i }).press('Enter')
    await expect(page.getByLabel(/password/i)).toBeVisible()
    await expect(page.getByRole('button', { name: /^sign in$/i })).toBeVisible()
  })

  test(`submitting while offline at ${size} width`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height })

    await page.goto('/registration')
    const email = page.getByLabel(/e[-\s]?mail/i)
    await expect(email).toBeVisible({ timeout: 20_000 })
    await page.context().setOffline(true)
    await submitByKeyboard(
      page,
      SYNTHETIC.registrationEmail,
      SYNTHETIC.registrationPassword,
      /create account/i
    )

    await expect(page.getByRole('alert')).toContainText(/offline, so nothing was sent/i)
    await expect(page.getByRole('alert')).toBeFocused()
    await expect(email).toHaveValue(SYNTHETIC.registrationEmail)
    await inspect(page, testInfo, `registration-offline-${size}`)
    await page.context().setOffline(false)
  })

  test(`opening a flow while offline at ${size} width`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height })

    await page.goto('/login')
    await expect(page.getByLabel(/e[-\s]?mail/i)).toBeVisible({ timeout: 20_000 })
    await page.context().setOffline(true)
    await page.getByRole('link', { name: /create account/i }).press('Enter')

    await expect(page.getByRole('alert')).toContainText(/your device is offline\. reconnect/i)
    await inspect(page, testInfo, `registration-load-offline-${size}`)

    await page.context().setOffline(false)
    await tabTo(page, page.getByRole('button', { name: /start a new registration/i }))
    await page.keyboard.press('Enter')
    await expect(page.getByLabel(/e[-\s]?mail/i)).toBeVisible()
  })

  test(`server failures at ${size} width`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height })
    const signIn = /^sign in$/i

    await page.goto('/login')
    await expect(page.getByLabel(/e[-\s]?mail/i)).toBeVisible({ timeout: 20_000 })
    await submitByKeyboard(page, SYNTHETIC.serverErrorEmail, SYNTHETIC.loginPassword, signIn)
    await expect(page.getByRole('alert')).toContainText(/could not submit this form/i)
    await expect(page.getByRole('alert')).toBeFocused()
    await inspect(page, testInfo, `login-submit-error-${size}`)

    // The alert follows the fields, and Firefox does not wrap Tab from the end of the page.
    await tabTo(page, page.getByLabel(/e[-\s]?mail/i), 'Shift+Tab')
    await submitByKeyboard(page, SYNTHETIC.unverifiedEmail, SYNTHETIC.loginPassword, signIn)
    await expect(page.getByRole('alert')).toContainText(/could not verify your ory session/i)
    const retry = page.getByRole('button', { name: /retry verification/i })
    await expect(retry).toBeVisible()
    await inspect(page, testInfo, `login-retry-verification-${size}`)
    await tabTo(page, retry)
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL('/')
  })

  test(`rechecks session after a login 400 at ${size} width`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    const requests = trackOryRequests(page)

    await page.goto('/login')
    await expect(page.getByLabel(/e[-\s]?mail/i)).toBeVisible({ timeout: 20_000 })
    const checksBeforeSubmit = requests.sessionChecks

    await submitByKeyboard(page, SYNTHETIC.loginEmail, SYNTHETIC.rejectedPassword, /^sign in$/i)
    await expect(page.getByRole('alert')).toContainText(/provided credentials are invalid/i)
    await expect.poll(() => requests.sessionChecks).toBe(checksBeforeSubmit + 1)
  })

  for (const { mode, restart } of [
    { mode: 'login', restart: /start a new sign in/i },
    { mode: 'registration', restart: /start a new registration/i },
  ]) {
    test(`${mode} for an existing session that cannot be confirmed at ${size} width`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height })

      await page.goto(`/${mode}?flow=ory-existing-session-checking-flow`)
      await expect(page.getByRole('status')).toContainText(/checking your session/i, {
        timeout: 20_000,
      })
      await inspect(page, testInfo, `${mode}-existing-session-checking-${size}`)

      await page.goto(`/${mode}?flow=ory-existing-session-flow`)
      await expect(page.getByRole('alert')).toContainText(/session could not be confirmed/i)
      await inspect(page, testInfo, `${mode}-session-lost-${size}`)

      await tabTo(page, page.getByRole('button', { name: restart }))
      await page.keyboard.press('Enter')
      await expect(page.getByLabel(/e[-\s]?mail/i)).toBeVisible()
      await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
      await inspect(page, testInfo, `${mode}-session-restarted-${size}`)
    })
  }

  test(`long server content at ${size} width`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height })

    await page.goto('/registration?flow=ory-long-flow')
    await expect(page.getByLabel(/work electronic mail address/i)).toBeVisible({
      timeout: 20_000,
    })
    await expect(page.getByRole('alert').first()).toContainText(/unbroken/i)
    await expectNoHorizontalOverflow(page)
    await inspect(page, testInfo, `registration-long-content-${size}`)
  })
}
