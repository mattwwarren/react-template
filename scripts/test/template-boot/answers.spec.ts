import { expect, test } from '@playwright/test'
import { loadConfigFromFile } from 'vite'

const profile = process.env.TEMPLATE_BOOT_EXPECTED_PROFILE
const provider = process.env.TEMPLATE_BOOT_EXPECTED_PROVIDER ?? 'mock'
const oryHostedUi = process.env.TEMPLATE_BOOT_EXPECTED_ORY_HOSTED_UI !== 'false'
const projectName = process.env.TEMPLATE_BOOT_EXPECTED_NAME
const apiUrl = process.env.TEMPLATE_BOOT_EXPECTED_API_URL
const expectedPort = Number(process.env.TEMPLATE_BOOT_EXPECTED_PORT)
const expectedMock = process.env.TEMPLATE_BOOT_EXPECTED_MOCK === 'true'

test('plain dev boots the selected generated profile without answer overrides', async ({
  page,
}) => {
  if (!profile || !projectName || !apiUrl || !Number.isSafeInteger(expectedPort)) {
    throw new Error('template boot expectations are missing')
  }
  const errors: string[] = []
  const requests: string[] = []
  // Generated projects ship no optional auth SDK, so these providers log one known error at boot.
  const missingSdkErrors: Record<string, string[]> = {
    auth0: [
      'Auth0 SDK (@auth0/auth0-react) not installed. Please run: npm install @auth0/auth0-react',
    ],
    keycloak: [
      "Keycloak initialization error: Error: Cannot find module 'keycloak-js' (optional auth SDK is not installed)",
    ],
  }
  const expectedErrors = profile === 'demo' ? (missingSdkErrors[provider] ?? []) : []
  page.on('pageerror', (error) => errors.push(error.stack ?? error.message))
  page.on('console', (message) => {
    // A logged Error object carries its stack on the following lines.
    if (message.type() === 'error') errors.push(message.text().split('\n')[0] ?? '')
  })
  page.on('request', (request) => {
    if (!request.isNavigationRequest()) requests.push(request.url())
  })

  await page.goto('/')
  await expect(page).toHaveTitle(projectName)
  const origin = new URL(page.url()).origin
  expect(new URL(page.url()).port).toBe(String(expectedPort))
  await expect(page.locator('vite-error-overlay')).toHaveCount(0)

  const configPath = new URL('../../vite.config.ts', import.meta.url).pathname
  const loaded = await loadConfigFromFile(
    { command: 'serve', mode: 'development' },
    configPath,
    process.cwd()
  )
  const proxy = loaded?.config.server?.proxy as Record<string, { target?: string }> | undefined
  expect(proxy?.['/api']?.target).toBe(apiUrl)

  const expectWorkerRegistration = () =>
    expect
      .poll(async () =>
        page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)
      )
      .toBe(expectedMock ? 1 : 0)

  if (profile === 'minimal') {
    const main = page.getByRole('main')
    await expect(main).toHaveCount(1)
    await expect(main.getByRole('heading', { level: 1, name: projectName })).toBeVisible()
    await expect(page.getByRole('navigation')).toHaveCount(0)
    await expectWorkerRegistration()

    for (const route of ['/login', '/auth/callback', '/users', '/organizations', '/documents']) {
      await page.goto(route)
      expect(new URL(page.url()).origin).toBe(origin)
      await expect(page).toHaveURL(new RegExp(`${route.replaceAll('/', '\\/')}$`))
      await expect(page.getByRole('heading', { level: 1, name: projectName })).toBeVisible()
    }
    const storage = await page.evaluate(() => ({
      local: localStorage.length,
      session: sessionStorage.length,
    }))
    expect(storage).toEqual({ local: 0, session: 0 })
    expect(
      requests.some((url) =>
        /\/api(?:\/|$)|\/socket\.io|\/auth(?:\/|$)|\/login(?:\?|$)/.test(new URL(url).pathname)
      )
    ).toBe(false)
  } else {
    await expect(page).toHaveURL(/\/login$/)
    if (provider === 'ory' && !oryHostedUi) {
      // The generated env sets no Kratos URL, so the local screen names the missing setting.
      await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
      await expect(page.getByRole('alert')).toContainText('VITE_ORY_SDK_URL is required')
    } else if (provider === 'mock') {
      await expect(page.getByLabel('Email')).toBeVisible()
      await expect(page.getByRole('button', { name: /^sign in$/i })).toBeVisible()
    } else {
      const label: Record<string, string> = {
        ory: 'Ory',
        auth0: 'Auth0',
        keycloak: 'Keycloak',
        cognito: 'AWS Cognito',
      }
      await expect(
        page.getByRole('button', { name: `Sign in with ${label[provider]}` })
      ).toBeVisible()
      await expect
        .poll(() => requests.some((url) => url.includes(`/src/auth/providers/${provider}.`)))
        .toBe(true)
    }
    await expectWorkerRegistration()

    if (expectedMock) {
      const response = await page.evaluate(async () => {
        const result = await fetch('/api/users?page=1&size=25')
        return { status: result.status, body: await result.json() }
      })
      expect(response.status).toBe(200)
      expect(response.body.items).toHaveLength(25)
      expect(response.body.total).toBeGreaterThanOrEqual(25)
    } else {
      expect(requests.some((url) => new URL(url).pathname.startsWith('/api/'))).toBe(false)
    }
  }

  // The SDK import settles after the login screen renders.
  await expect.poll(() => errors).toEqual(expectedErrors)
})
