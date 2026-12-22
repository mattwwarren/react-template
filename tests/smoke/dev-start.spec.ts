import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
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

test('Vite proxies the configured API URL only for the development server', async () => {
  const testInfo = test.info()
  const sourceConfig = fileURLToPath(new URL('../../vite.config.ts', import.meta.url))
  const configDir = testInfo.outputPath('vite-proxy-config')
  const configPath = join(configDir, 'vite.config.ts')
  const envPath = join(configDir, '.env.development')
  const localEnvPath = join(configDir, '.env.development.local')
  const workerApiUrl = process.env.VITE_API_URL

  await mkdir(configDir, { recursive: true })
  await copyFile(sourceConfig, configPath)

  const loadDevelopmentProxy = async () => {
    const loaded = await loadConfigFromFile(
      { command: 'serve', mode: 'development' },
      configPath,
      configDir
    )
    expect(loaded).not.toBeNull()
    const proxy = loaded?.config.server?.proxy?.['/api']
    expect(proxy).toBeDefined()
    if (!proxy || typeof proxy === 'string')
      throw new Error('Vite did not configure the /api proxy')
    return proxy
  }

  try {
    await writeFile(envPath, 'VITE_API_URL=http://file-api.example.test:8100\n')
    await writeFile(localEnvPath, 'VITE_API_URL=http://local-api.example.test:8101\n')
    delete process.env.VITE_API_URL

    const localProxy = await loadDevelopmentProxy()
    expect(localProxy.target).toBe('http://local-api.example.test:8101')
    expect(localProxy.rewrite?.('/api/users?page=1&size=10')).toBe('/users?page=1&size=10')

    await rm(localEnvPath)
    const fileProxy = await loadDevelopmentProxy()
    expect(fileProxy.target).toBe('http://file-api.example.test:8100')

    process.env.VITE_API_URL = 'http://shell-api.example.test:8102'
    const shellProxy = await loadDevelopmentProxy()
    expect(shellProxy.target).toBe('http://shell-api.example.test:8102')

    delete process.env.VITE_API_URL
    await rm(envPath)
    await expect(loadDevelopmentProxy()).rejects.toThrow(/VITE_API_URL.*absolute HTTP\(S\)/)

    for (const configEnv of [
      { command: 'serve', mode: 'development', isPreview: true },
      { command: 'build', mode: 'production' },
    ] as const) {
      const loaded = await loadConfigFromFile(configEnv, configPath, configDir)
      expect(loaded?.config.server?.proxy).toBeUndefined()
    }
  } finally {
    if (workerApiUrl === undefined) delete process.env.VITE_API_URL
    else process.env.VITE_API_URL = workerApiUrl
  }
})
