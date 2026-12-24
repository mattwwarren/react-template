import { defineConfig, devices } from '@playwright/test'

const gatewaySelected = process.env.ORY_GATEWAY === '1'
const gatewayFrontend = process.env.FRONTEND_URL
if (gatewaySelected) {
  if (!gatewayFrontend) throw new Error('FRONTEND_URL is required when ORY_GATEWAY=1.')
  let parsed: URL
  try {
    parsed = new URL(gatewayFrontend)
  } catch {
    throw new Error('FRONTEND_URL must be an absolute HTTPS frontend origin.')
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== '/' ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error(
      'FRONTEND_URL must be an absolute HTTPS frontend origin without credentials, path, query or fragment.'
    )
  }
}

/**
 * Playwright configuration for integration tests against real backend.
 *
 * Unlike the E2E config (playwright.config.ts) which uses MSW mocks,
 * this config runs tests against a real backend deployed via DevSpace.
 */
export default defineConfig({
  testDir: './tests/integration',
  ...(gatewaySelected
    ? { testMatch: '**/ory-gateway.spec.ts' }
    : { testIgnore: '**/ory-gateway.spec.ts' }),

  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: gatewaySelected ? 0 : process.env.CI ? 2 : 0,
  workers: 1,
  ...(gatewaySelected ? { timeout: 300_000 } : {}),

  reporter: gatewaySelected
    ? [['list']]
    : [['html', { outputFolder: 'playwright-integration-report' }], ['list']],

  use: {
    // Connect to real backend via port-forward
    baseURL: gatewaySelected
      ? gatewayFrontend
      : process.env.FRONTEND_URL || 'http://localhost:5173',

    trace: gatewaySelected ? 'off' : 'on-first-retry',
    screenshot: gatewaySelected ? 'off' : 'only-on-failure',
    ...(gatewaySelected ? { video: 'off' as const } : {}),
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],

  // No webServer - frontend is already running in Kubernetes
  // DevSpace pipeline handles port-forwarding
})
