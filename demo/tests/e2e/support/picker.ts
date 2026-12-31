import type { Page } from '@playwright/test'
import { expect } from '../utils/fixtures'
import { failRequestsAfterReload } from './failing-requests'

export interface Discovery {
  items: Array<{ id: string; name: string; enabled: boolean }>
  page: number
  size: number
  total: number
  pages: number
}

export async function readDiscovery(page: Page): Promise<Discovery> {
  return page.evaluate(async () => (await fetch('/api/organizations?page=1&size=100')).json())
}

/** Reload into the post-login picker with its organization read held. */
export async function openLoadingPicker(page: Page, body?: Discovery): Promise<void> {
  await page.evaluate(() => {
    localStorage.removeItem('selectedOrganizationId')
    history.replaceState({}, '', '/auth/callback?aal=aal1')
  })
  // `body` answers the held read in place of the mock backend; status and detail then describe it.
  await failRequestsAfterReload(page, {
    method: 'GET',
    path: '/api/organizations',
    query: 'size=100',
    status: body ? 200 : 503,
    detail: 'Unused',
    held: true,
    ...(body ? { body } : {}),
  })
  await expect(page.getByText('Loading organizations...')).toBeVisible()
}

/** Reload into the loading picker with one enabled organization still to arrive. */
export async function openLoneOrganizationPicker(page: Page): Promise<void> {
  const discovery = await readDiscovery(page)
  const items = discovery.items.filter((item) => item.enabled).slice(0, 1)
  await openLoadingPicker(page, { ...discovery, items, total: 1, pages: 1 })
}

export async function openConfirmation(page: Page): Promise<void> {
  await page.getByRole('button', { name: /Account menu/ }).press('Enter')
  await page.getByRole('menuitem', { name: 'Disable my account' }).press('Enter')
  await expect(page.getByRole('alertdialog')).toBeVisible()
}
