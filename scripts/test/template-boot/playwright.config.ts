import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { defineConfig, devices } from '@playwright/test'

const root = resolve(process.cwd())
const port = Number(process.env.TEMPLATE_BOOT_EXPECTED_PORT)
const expectedMock = process.env.TEMPLATE_BOOT_EXPECTED_MOCK === 'true'
const id = randomUUID()
const { identity } = await import(
  pathToFileURL(resolve(root, 'scripts/test/playwright-server-fixture.mjs')).href
)
const rootSha256 = identity(root, id, expectedMock).rootSha256
const origin = `http://127.0.0.1:${port}`
const pathValue = process.env.PATH ?? ''
const homeValue = process.env.HOME ?? '/tmp'

if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
  throw new Error('TEMPLATE_BOOT_EXPECTED_PORT must be a valid port')
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}

export default defineConfig({
  testDir: import.meta.dirname,
  testMatch: 'answers.spec.ts',
  globalSetup: resolve(root, 'tests/playwright-server.ts'),
  metadata: {
    e2eServer: {
      id,
      mock: expectedMock,
      rootSha256,
      reuse: false,
      expectedPort: port,
    },
  },
  use: {
    baseURL: origin,
    ...devices['Desktop Chrome'],
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    // Do not use cleanEnv from the fixture: it injects VITE_API_URL and would
    // override the generated answer this plain-dev probe must verify.
    command: `env -i PATH=${shellQuote(pathValue)} HOME=${shellQuote(homeValue)} E2E_SERVER_ID=${id} npm run dev -- --host 127.0.0.1 --strictPort`,
    cwd: root,
    url: origin,
    reuseExistingServer: false,
    timeout: 120_000,
    wait: { stdout: /E2E_SERVER_READY port=(?<boundPort>\d+)\n/ },
  },
})
