import type { Page } from '@playwright/test'
import { expect } from '../utils/fixtures'

/**
 * Switch organization from the header and wait for the reload it causes: the same page is on
 * screen before and after. Choosing the selected organization reloads nothing.
 */
export async function switchOrganization(page: Page, name: string): Promise<void> {
  const switcher = page.locator(
    'header button[aria-haspopup="menu"]:not([aria-label^="Account menu"])'
  )
  await expect(switcher).toBeVisible()
  if ((await switcher.getAttribute('title')) === name) return
  await switcher.click()
  const reloaded = page.waitForEvent('load')
  // By the name's own text: the item's accessible name also carries its badges.
  const item = page.getByRole('menuitem').filter({ has: page.getByText(name, { exact: true }) })
  await item.click()
  await reloaded
}

/** Select the organization in this row of the list, and stay on the list. */
export async function selectOrganization(
  page: Page,
  row = 0
): Promise<{ name: string; href: string; id: string }> {
  await page.goto('/organizations')
  const link = page.locator('table tbody tr').nth(row).locator('a').first()
  await expect(link).toBeVisible()
  const name = (await link.textContent())?.trim() ?? ''
  const href = (await link.getAttribute('href')) ?? ''
  await switchOrganization(page, name)
  await expect(page.getByRole('table')).toBeVisible()
  return { name, href, id: href.split('/').at(-1) ?? '' }
}
