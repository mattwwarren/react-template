import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { loadConfigFromFile } from 'vite'

const reactRuntimeDiagnostics = [
  /\binvalid hook call\b/i,
  /\b(?:more than one|multiple|duplicate|two) copies? of react\b/i,
  /\b(?:more than one|multiple|duplicate|two) instances? of react\b/i,
  /\b(?:multiple|duplicate|two) react (?:copies|instances|versions)\b/i,
  /(?:dispatcher|hook dispatcher).{0,40}null|null.{0,40}(?:dispatcher|hook)/i,
  /cannot read (?:properties|property) of null.{0,60}\buse[A-Z]/i,
]

test('plain dev startup renders login without React runtime errors', async ({ page }) => {
  const diagnostics: string[] = []

  page.on('pageerror', (error) => {
    diagnostics.push(`pageerror: ${error.stack ?? error.message}`)
  })
  page.on('console', (message) => {
    const text = message.text()
    if (reactRuntimeDiagnostics.some((pattern) => pattern.test(text))) {
      diagnostics.push(`console ${message.type()}: ${text}`)
    }
  })

  await page.goto('/login')
  await expect.soft(page.getByRole('button', { name: /sign in/i })).toBeVisible()
  expect.soft(diagnostics, diagnostics.join('\n')).toEqual([])
})

test('Vite skips optional auth SDKs in development and externalizes them in builds', async () => {
  const configPath = fileURLToPath(new URL('../../vite.config.ts', import.meta.url))
  const loaded = await loadConfigFromFile({ command: 'serve', mode: 'development' }, configPath)

  expect(loaded).not.toBeNull()
  const optionalAuthSdks = [
    '@ory/client-fetch',
    '@auth0/auth0-react',
    'keycloak-js',
    'aws-amplify',
    'aws-amplify/auth',
  ]
  expect(loaded?.config.build?.rollupOptions?.external).toEqual(optionalAuthSdks)
  expect(loaded?.config.optimizeDeps?.exclude).toEqual(optionalAuthSdks)
})
