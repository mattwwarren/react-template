// Two pages of one browser context: the session is replaced while the first is mid-cleanup.
import type { Page } from '@playwright/test'
import {
  type ActivationOperations,
  type GatewayCodeHandoff,
  openPrivateHandoff,
} from './ory-harness'

/** Sets a password and stops at the first session read of cleanup, until `release` is called. */
export async function pauseActivationAtCleanup(
  page: Page,
  operations: ActivationOperations,
  handoff: GatewayCodeHandoff,
  password: string
): Promise<{ release: () => void }> {
  let release: () => void = () => undefined
  let signalPaused: () => void = () => undefined
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const paused = new Promise<void>((resolve) => {
    signalPaused = resolve
  })
  let hasPaused = false
  await page.route('**/api/__ory/sessions/whoami', async (route) => {
    if (operations.settingsWrites > 0 && !hasPaused) {
      hasPaused = true
      signalPaused()
      await held
    }
    await route.continue()
  })
  await openPrivateHandoff(page, handoff.entryUrl)
  await page.getByLabel(/recovery code/i).fill(handoff.recoveryCode)
  await page.getByRole('button', { name: /continue/i }).click()
  await page.getByLabel(/^password$/i).fill(password)
  await page.getByRole('button', { name: /set password/i }).click()
  await paused
  return { release }
}

/**
 * Signs out at Kratos without the app's logout, which would clear the stored organization and make
 * the other page reload before it could report the replacement.
 */
export async function endSessionThroughKratos(page: Page): Promise<void> {
  const ended = await page.evaluate(async () => {
    const created = await fetch('/api/__ory/self-service/logout/browser', {
      credentials: 'include',
      headers: { Accept: 'application/json' },
    })
    if (!created.ok) return false
    const { logout_token } = (await created.json()) as { logout_token: string }
    const done = await fetch(
      `/api/__ory/self-service/logout?token=${encodeURIComponent(logout_token)}`,
      { credentials: 'include', headers: { Accept: 'application/json' } }
    )
    return done.ok
  })
  if (!ended) throw new Error('The temporary invitation session could not be ended at Kratos.')
}
