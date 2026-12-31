import { createPlaywrightConfig } from './tests/playwright-server.ts'

const isOryRun = process.env.E2E_ORY === '1'
const isOryInviteOnly = process.env.E2E_ORY_INVITE_ONLY === '1'
const config = createPlaywrightConfig(
  'mock',
  isOryRun ? { env: { ...process.env, E2E_REUSE_SERVER: undefined } } : undefined
)

const webServer = config.webServer
if (webServer && !Array.isArray(webServer)) {
  webServer.env = {
    ...webServer.env,
    VITE_AUTH_PROVIDER: isOryRun ? 'ory' : 'mock',
    ...(isOryRun ? { VITE_ORY_REGISTRATION_ENABLED: isOryInviteOnly ? 'false' : 'true' } : {}),
  }
  if (isOryRun) {
    const port = /--port (\d+)/.exec(webServer.command)?.[1]
    if (!port) throw new Error('The isolated Ory run could not resolve its Playwright server port')
    webServer.env.VITE_ORY_HOSTED_UI = 'false'
    webServer.env.VITE_ORY_SDK_URL = `http://127.0.0.1:${port}/api/__ory`
  }
} else if (isOryRun) {
  throw new Error('The isolated Ory run requires its own Playwright web server')
}

export default isOryRun
  ? {
      ...config,
      ...(isOryInviteOnly ? { workers: 2 } : {}),
      testMatch: '**/ory*.spec.ts',
      outputDir: isOryInviteOnly
        ? 'test-results/ory-invite-only'
        : 'test-results/ory-registration-enabled',
      reporter: [
        [
          'html',
          {
            outputFolder: isOryInviteOnly
              ? 'test-results/ory-invite-only-report'
              : 'test-results/ory-registration-enabled-report',
          },
        ],
        ['list'],
      ],
    }
  : {
      ...config,
      // Playwright empties outputDir at start; a subfolder spares the Ory run's results and report.
      outputDir: 'test-results/main',
      testIgnore: '**/ory*.spec.ts',
    }
