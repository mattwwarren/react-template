import type { Page } from '@playwright/test'
import { capture, setTheme } from './support/capture'
import { failRequestsAfterReload, settleRequest } from './support/failing-requests'
import { expect, test } from './utils/fixtures'

// Acceptance criteria, for the account confirmation opened while organizations load:
// - An account with no organizations lands on the Welcome title, not the document body.
// - A single enabled organization is selected and the header's account control takes focus.
// - A refusal shown in the dialog is what the replacement picker announces.

const DISCARDED =
  'Your session changed or could not be verified. Check which account is signed in and confirm again.'
const EXPLANATION = 'Assign another enabled owner first.'

interface Discovery {
  items: Array<{ enabled: boolean }>
  page: number
  size: number
  total: number
  pages: number
}

async function readDiscovery(page: Page): Promise<Discovery> {
  return page.evaluate(async () => (await fetch('/api/organizations?page=1&size=100')).json())
}

/** Reload into the post-login picker with its organization read held. */
async function openLoadingPicker(page: Page, body?: Discovery): Promise<void> {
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

async function openConfirmation(page: Page): Promise<void> {
  await page.getByRole('button', { name: /Account menu/ }).press('Enter')
  await page.getByRole('menuitem', { name: 'Disable my account' }).press('Enter')
  await expect(page.getByRole('alertdialog')).toBeVisible()
}

test('an account with no organizations keeps focus on the welcome title', async ({ page }) => {
  const discovery = await readDiscovery(page)
  await openLoadingPicker(page, { ...discovery, items: [], total: 0, pages: 0 })
  await openConfirmation(page)

  await settleRequest(page, 'fail')

  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(page.getByText('Welcome!')).toBeFocused()
  await expect(page.getByRole('status')).toContainText(DISCARDED)
  await capture(page, 'picker-welcome-focus-light')
  await setTheme(page, true)
  await capture(page, 'picker-welcome-focus-dark', { dark: true })
})

test('an auto-selected organization hands focus to the header account control', async ({
  page,
}) => {
  const discovery = await readDiscovery(page)
  const items = discovery.items.filter((item) => item.enabled).slice(0, 1)
  await openLoadingPicker(page, { ...discovery, items, total: 1, pages: 1 })
  await openConfirmation(page)

  // Selecting an organization reloads the document, which holds its own read again.
  const reloaded = page.waitForEvent('load')
  await settleRequest(page, 'fail')
  await reloaded
  await settleRequest(page, 'pass')

  await expect(page.getByRole('heading', { name: /dashboard/i })).toBeVisible()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Account menu/ })).toBeFocused()
  await capture(page, 'picker-auto-select-focus-light')
  await setTheme(page, true)
  await capture(page, 'picker-auto-select-focus-dark', { dark: true })
})

test('a refusal is still what the loaded picker announces', async ({ page }) => {
  // Installed first, so the held read below is the request that `settleRequest` controls.
  // The refusal is answered in the page, so the single POST is counted in the unit test.
  await failRequestsAfterReload(page, {
    method: 'POST',
    path: '/api/users/me/disable',
    status: 409,
    detail: EXPLANATION,
  })
  await openLoadingPicker(page)
  await openConfirmation(page)
  const dialog = page.getByRole('alertdialog')
  await dialog.getByRole('button', { name: 'Disable my account' }).press('Enter')
  await expect(dialog.getByRole('alert')).toContainText(EXPLANATION)

  await settleRequest(page, 'pass')

  await expect(page.getByRole('heading', { name: 'Select Organization' })).toBeVisible()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('status')).toContainText(EXPLANATION)
  await expect(page.getByRole('status')).not.toContainText(DISCARDED)
  await capture(page, 'picker-refusal-kept-light')
  await setTheme(page, true)
  await capture(page, 'picker-refusal-kept-dark', { dark: true })
})
