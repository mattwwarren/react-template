import type { Page } from '@playwright/test'
import { expect } from '../utils/fixtures'
import { assertAccessible } from './axe.mjs'
import { enableDarkTheme, expectScheme, waitForFiniteAnimations } from './theme'

const CAPTURES = 'test-results/disable-access'

/** Screenshot and axe-scan one state of the disable-access flows. */
export async function capture(
  page: Page,
  name: string,
  { dark = false, within }: { dark?: boolean; within?: string } = {}
): Promise<void> {
  await waitForFiniteAnimations(page)
  await expectScheme(page, dark)
  await page.screenshot({ path: `${CAPTURES}/${name}.png` })
  await assertAccessible(page, `disable-access-${name}`, within ? { within } : {})
}

export async function setTheme(page: Page, dark: boolean): Promise<void> {
  if (dark) return enableDarkTheme(page)
  await page.evaluate(() => document.documentElement.classList.remove('dark'))
  await waitForFiniteAnimations(page)
}

// A scan that lands while a toast fades out measures its half-transparent text. `owed` names a toast
// still to come: a mutation raises it only after its refetches, so none may exist yet.
export async function toastsGone(page: Page, owed?: string): Promise<void> {
  if (owed) await expect(page.getByText(owed)).toBeVisible()
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15000 })
}
