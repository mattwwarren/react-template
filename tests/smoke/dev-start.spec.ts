import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { build, loadConfigFromFile } from 'vite'

const reactRuntimeDiagnostics = [
  /\binvalid hook call\b/i,
  /\b(?:more than one|multiple|duplicate|two) copies? of react\b/i,
  /\b(?:more than one|multiple|duplicate|two) instances? of react\b/i,
  /\b(?:multiple|duplicate|two) react (?:copies|instances|versions)\b/i,
  /(?:dispatcher|hook dispatcher).{0,40}null|null.{0,40}(?:dispatcher|hook)/i,
  /cannot read (?:properties|property) of null.{0,60}\buse[A-Z]/i,
]

// demo-profile:start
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

// demo-profile:end

// demo-profile:start
// Acceptance: Vite excludes optional auth SDK IDs from dev scans and keeps them external in
// production builds, including aws-amplify/utils, so absent SDK packages stay unbundled.
test('Vite skips optional auth SDKs in development and externalizes them in builds', async () => {
  const configPath = fileURLToPath(new URL('../../vite.config.ts', import.meta.url))
  const [developmentConfig, productionConfig] = await Promise.all([
    loadConfigFromFile({ command: 'serve', mode: 'development' }, configPath),
    loadConfigFromFile({ command: 'build', mode: 'production' }, configPath),
  ])

  expect(developmentConfig).not.toBeNull()
  expect(productionConfig).not.toBeNull()
  const packageJson = JSON.parse(
    await readFile(new URL('../../package.json', import.meta.url), 'utf8')
  ) as { dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown> }
  const declaresOry =
    Object.hasOwn(packageJson.dependencies ?? {}, '@ory/client-fetch') ||
    Object.hasOwn(packageJson.devDependencies ?? {}, '@ory/client-fetch')
  const optionalAuthSdks = [
    '@auth0/auth0-react',
    'keycloak-js',
    'aws-amplify',
    'aws-amplify/auth',
    'aws-amplify/utils',
    ...(!declaresOry ? ['@ory/client-fetch'] : []),
  ]
  expect(productionConfig?.config.build?.rolldownOptions?.external).toEqual(optionalAuthSdks)
  expect(developmentConfig?.config.optimizeDeps?.exclude).toEqual(optionalAuthSdks)

  const testInfo = test.info()
  const probeDir = testInfo.outputPath('vite-auth-sdk-probe')
  const probePath = join(probeDir, 'auth-sdk-probe.js')
  const appEntry = fileURLToPath(new URL('../../index.html', import.meta.url))
  const probeSource = `export const sdkLoads = Promise.all([
  import('@ory/client-fetch'),
  import('@auth0/auth0-react'),
  import('keycloak-js'),
  import('aws-amplify'),
  import('aws-amplify/auth'),
  import('aws-amplify/utils'),
])\n`

  await mkdir(probeDir, { recursive: true })
  await writeFile(probePath, probeSource)

  const result: unknown = await build({
    configFile: configPath,
    mode: 'production',
    build: {
      write: false,
      rolldownOptions: {
        input: {
          app: appEntry,
          authSdkProbe: probePath,
        },
      },
    },
  })
  const chunks = javaScriptChunks(result)
  expect(chunks.length).toBeGreaterThan(0)

  const dynamicImports = chunks.flatMap((chunk) => chunk.dynamicImports)
  expect(dynamicImports).toEqual(expect.arrayContaining(optionalAuthSdks))

  const bundledSdkModules = chunks.flatMap((chunk) =>
    Object.keys(chunk.modules).filter((moduleId) =>
      optionalAuthSdks.some((specifier) => isPackageModule(moduleId, specifier))
    )
  )
  expect(bundledSdkModules).toEqual([])
  const bundledOryModules = chunks.flatMap((chunk) =>
    Object.keys(chunk.modules).filter((moduleId) => isPackageModule(moduleId, '@ory/client-fetch'))
  )
  expect(bundledOryModules.length > 0).toBe(declaresOry)
})
// demo-profile:end

test('production build splits vendor and query chunks', async () => {
  const configPath = fileURLToPath(new URL('../../vite.config.ts', import.meta.url))
  const result: unknown = await build({
    configFile: configPath,
    mode: 'production',
    build: { write: false },
  })
  const chunks = javaScriptChunks(result)

  const vendorChunk = chunks.find((chunk) => !chunk.isEntry && chunk.name === 'vendor')
  const queryChunk = chunks.find((chunk) => !chunk.isEntry && chunk.name === 'query')
  expect(vendorChunk).toBeDefined()
  expect(queryChunk).toBeDefined()

  const vendorModules = Object.keys(vendorChunk?.modules ?? {})
  const queryModules = Object.keys(queryChunk?.modules ?? {})
  expect(vendorModules.some((moduleId) => isPackageModule(moduleId, 'react'))).toBe(true)
  expect(vendorModules.some((moduleId) => isPackageModule(moduleId, 'react-dom'))).toBe(true)
  expect(vendorModules.some((moduleId) => isPackageModule(moduleId, 'react-router'))).toBe(true)
  expect(queryModules.some((moduleId) => isPackageModule(moduleId, '@tanstack/react-query'))).toBe(
    true
  )
  expect(queryModules.some((moduleId) => isPackageModule(moduleId, '@tanstack/query-core'))).toBe(
    true
  )
})

function javaScriptChunks(result: unknown): JavaScriptChunk[] {
  const outputGroups: unknown[] = Array.isArray(result) ? result : [result]
  return outputGroups.flatMap((group) => {
    if (
      typeof group !== 'object' ||
      group === null ||
      !('output' in group) ||
      !Array.isArray(group.output)
    ) {
      throw new Error('Vite returned a watcher or invalid build output')
    }

    const output: unknown[] = group.output
    return output.filter(isJavaScriptChunk)
  })
}

type JavaScriptChunk = {
  type: 'chunk'
  fileName: string
  name: string
  isEntry: boolean
  dynamicImports: string[]
  modules: Record<string, unknown>
}

function isJavaScriptChunk(value: unknown): value is JavaScriptChunk {
  if (typeof value !== 'object' || value === null) return false
  if (!('type' in value) || value.type !== 'chunk') return false
  if (!('fileName' in value) || typeof value.fileName !== 'string') return false
  if (!value.fileName.endsWith('.js')) return false
  if (!('name' in value) || typeof value.name !== 'string') return false
  if (!('isEntry' in value) || typeof value.isEntry !== 'boolean') return false
  if (!('dynamicImports' in value) || !isStringArray(value.dynamicImports)) return false
  if (
    !('modules' in value) ||
    typeof value.modules !== 'object' ||
    value.modules === null ||
    Array.isArray(value.modules)
  ) {
    return false
  }

  return true
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item: unknown) => typeof item === 'string')
}

function isPackageModule(moduleId: string, specifier: string): boolean {
  const normalized = moduleId.replaceAll('\\', '/')
  const packagePath = `node_modules/${specifier}`
  return (
    normalized === packagePath ||
    normalized.startsWith(`${packagePath}/`) ||
    normalized.endsWith(`/${packagePath}`) ||
    normalized.includes(`/${packagePath}/`)
  )
}

// Acceptance criteria:
// - Missing or empty VITE_API_URL uses http://localhost:8000 for the dev proxy.
// - An explicit valid URL wins; relative, malformed, and non-HTTP(S) URLs fail.
// - Browser requests keep the same-origin /api path, with only Vite rewriting upstream.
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
  await copyFile(
    fileURLToPath(new URL('../../package.json', import.meta.url)),
    join(configDir, 'package.json')
  )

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
    const defaultProxy = await loadDevelopmentProxy()
    expect(defaultProxy.target).toBe('http://localhost:8000')

    await writeFile(envPath, 'VITE_API_URL=\n')
    const emptyProxy = await loadDevelopmentProxy()
    expect(emptyProxy.target).toBe('http://localhost:8000')

    for (const invalidTarget of ['/api', 'not-a-url', 'ftp://api.example.test']) {
      await writeFile(envPath, `VITE_API_URL=${invalidTarget}\n`)
      await expect(loadDevelopmentProxy()).rejects.toThrow(/VITE_API_URL.*absolute HTTP\(S\)/)
    }

    for (const configEnv of [
      { command: 'serve', mode: 'development', isPreview: true },
      { command: 'build', mode: 'production' },
    ] as const) {
      const loaded = await loadConfigFromFile(configEnv, configPath, configDir)
      expect(loaded?.config.server?.proxy).toBeUndefined()
    }
  } finally {
    await rm(localEnvPath, { force: true })
    await rm(envPath, { force: true })
    if (workerApiUrl === undefined) delete process.env.VITE_API_URL
    else process.env.VITE_API_URL = workerApiUrl
  }
})
