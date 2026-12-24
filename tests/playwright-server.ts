import { createHash, randomInt, randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, devices, type FullConfig, type PlaywrightTestConfig } from '@playwright/test'

const CONFIG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REUSABLE_ID = 'e2e-reusable-mock'
const BOUND_PORT_PATTERN = /E2E_SERVER_READY port=(?<boundPort>\d+)\n/

type ServerKind = 'mock' | 'smoke'

interface ConfigOptions {
  env?: NodeJS.ProcessEnv
  root?: string
  startingPort?: number
}

function parsePort(value: string | undefined): number | undefined {
  if (value === undefined) return undefined
  if (!/^\d+$/.test(value)) throw new Error('E2E_PORT must be a decimal port from 1 through 65535')
  const port = Number(value)
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error('E2E_PORT must be a decimal port from 1 through 65535')
  }
  return port
}

function rootDigest(root: string): string {
  return createHash('sha256').update(realpathSync(root)).digest('hex')
}

export function createPlaywrightConfig(
  kind: ServerKind,
  options: ConfigOptions = {}
): PlaywrightTestConfig {
  const env = options.env ?? process.env
  const root = realpathSync(options.root ?? CONFIG_ROOT)
  const isMock = kind === 'mock'
  const ci = Boolean(env.CI)
  const requestedReuse = isMock && !ci && env.E2E_REUSE_SERVER === '1'
  const overridePort = parsePort(env.E2E_PORT)
  const reuse = requestedReuse
  if (
    options.startingPort !== undefined &&
    (!Number.isSafeInteger(options.startingPort) ||
      options.startingPort < 1 ||
      options.startingPort > 65535)
  ) {
    throw new Error('startingPort must be an integer from 1 through 65535')
  }
  const port = overridePort ?? (reuse ? 5173 : (options.startingPort ?? randomInt(49152, 65536)))
  const id = reuse ? REUSABLE_ID : randomUUID()
  const digest = rootDigest(root)
  const expectedPort = overridePort ?? (reuse ? port : undefined)

  const serverEnv: Record<string, string> = {
    VITE_USE_MOCKS: String(isMock),
    E2E_SERVER_ID: id,
    E2E_VITE_CACHE_DIR: join(root, 'node_modules', '.vite-playwright'),
  }
  // The owned demo suite always exercises mock login, independent of the generated provider answer.
  serverEnv.VITE_AUTH_PROVIDER = 'mock'

  const webServer = reuse
    ? undefined
    : {
        // --bypass-lock: a SIGKILLed server's lock record outlives it where nothing reaps zombies (CI job
        // containers). These servers take their own port and are identity-checked in globalSetup.
        command:
          kind === 'mock'
            ? `npm run dev:mock -- --host 127.0.0.1 --port ${port}${overridePort === undefined ? '' : ' --strictPort'} --bypass-lock`
            : `npm run dev -- --host 127.0.0.1 --port ${port}${overridePort === undefined ? '' : ' --strictPort'} --bypass-lock`,
        cwd: root,
        env: serverEnv,
        reuseExistingServer: false,
        timeout: 120 * 1000,
        wait: { stdout: BOUND_PORT_PATTERN },
      }

  return defineConfig({
    metadata: {
      e2eServer: {
        id,
        mock: isMock,
        rootSha256: digest,
        reuse,
        expectedPort: expectedPort ?? null,
      },
    },
    testDir: kind === 'mock' ? './tests/e2e' : './tests/smoke',
    fullyParallel: kind === 'mock',
    forbidOnly: kind === 'mock' && ci,
    retries: kind === 'mock' && ci ? 2 : 0,
    workers: kind === 'mock' && ci ? 2 : undefined,
    globalTimeout: kind === 'mock' && ci ? 30 * 60 * 1000 : undefined,
    reporter:
      kind === 'mock' ? [['html', { outputFolder: 'playwright-report' }], ['list']] : undefined,
    globalSetup: './tests/playwright-server.ts',
    use:
      kind === 'mock'
        ? {
            trace: 'on-first-retry',
            screenshot: 'only-on-failure',
          }
        : {},
    projects:
      kind === 'mock'
        ? [
            { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
            ...(ci || env.E2E_ALL_BROWSERS
              ? [
                  { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
                  { name: 'webkit', use: { ...devices['Desktop Safari'] } },
                ]
              : []),
          ]
        : [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
    webServer,
  })
}

export default async function globalSetup(config: FullConfig): Promise<void> {
  const metadata = config.metadata.e2eServer
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    throw new Error('Playwright server identity metadata is missing')
  }
  const expected = metadata as Record<string, unknown>
  const expectedId = expected.id
  const expectedMock = expected.mock
  const expectedRoot = expected.rootSha256
  const reuse = expected.reuse
  const expectedPort = expected.expectedPort
  const announcedPortText = process.env.BOUNDPORT
  if (
    typeof expectedId !== 'string' ||
    typeof expectedRoot !== 'string' ||
    typeof expectedMock !== 'boolean' ||
    typeof reuse !== 'boolean' ||
    (expectedPort !== null && typeof expectedPort !== 'number')
  ) {
    throw new Error('Playwright server identity metadata is missing')
  }

  const port = expectedPort ?? (reuse ? 5173 : Number(announcedPortText))
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error('Playwright server did not announce a valid bound port')
  }
  if (!reuse && !announcedPortText) {
    throw new Error('Playwright server did not announce its bound port')
  }
  if (!reuse && expectedPort !== null && announcedPortText !== String(expectedPort)) {
    throw new Error(`Playwright server bound port ${announcedPortText}; expected ${expectedPort}`)
  }

  const origin = `http://127.0.0.1:${port}`
  const identityUrl = `${origin}/__e2e/identity`
  let response: Response
  try {
    response = await fetch(identityUrl, {
      redirect: 'manual',
      signal: AbortSignal.timeout(3000),
    })
  } catch {
    throw new Error(
      `Playwright server identity probe failed at ${origin}: request did not complete`
    )
  }
  if (response.status !== 200) {
    throw new Error(
      `Playwright server identity probe failed at ${origin}: expected HTTP 200, received ${response.status}`
    )
  }
  if (!response.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    throw new Error(`Playwright server identity probe failed at ${origin}: response was not JSON`)
  }

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new Error(
      `Playwright server identity probe failed at ${origin}: response was not valid JSON`
    )
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error(
      `Playwright server identity probe failed at ${origin}: response had the wrong shape`
    )
  }
  const value = payload as Record<string, unknown>
  const keys = Object.keys(value).sort()
  if (keys.join(',') !== 'id,mock,rootSha256') {
    throw new Error(
      `Playwright server identity probe failed at ${origin}: response had the wrong keys`
    )
  }
  if (value.id !== expectedId || value.mock !== expectedMock || value.rootSha256 !== expectedRoot) {
    throw new Error(
      `Playwright server identity probe failed at ${origin}: server identity did not match this run`
    )
  }
  process.env.PLAYWRIGHT_TEST_BASE_URL = origin
}
