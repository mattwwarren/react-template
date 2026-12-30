import type { Locator, Page } from '@playwright/test'
import { assertAccessible } from './support/axe.mjs'
import { enableDarkTheme, expectScheme, waitForFiniteAnimations } from './support/theme'
import { expect, test } from './utils/fixtures'

// Acceptance criteria:
// - A disabled organization is marked in the list, the switcher and the upload choices, and its
//   scoped pages are replaced by an explanation with a way back.
// - Long organization names can be read in full in the switcher.
// - One confirmation sends one request.
// - Account messages (discarded consent, failed sign-out) are visible, also at 390px and from the
//   organization picker.

const LONG_NAME =
  'Northern Lights Community Cooperative Research and Development Alliance of the Valleys'
const CAPTURES = 'test-results/disable-access'
const NARROW = { width: 390, height: 844 }
const WIDE = { width: 1280, height: 720 }
// Narrow message scans cover the header, where the messages are. The dashboard body under them
// has no focusable content to scroll by, which predates account messages.

async function capture(
  page: Page,
  name: string,
  { dark = false, within }: { dark?: boolean; within?: string } = {}
): Promise<void> {
  await waitForFiniteAnimations(page)
  await expectScheme(page, dark)
  await page.screenshot({ path: `${CAPTURES}/${name}.png` })
  await assertAccessible(page, `disable-access-${name}`, within ? { within } : {})
}

async function setTheme(page: Page, dark: boolean): Promise<void> {
  if (dark) return enableDarkTheme(page)
  await page.evaluate(() => document.documentElement.classList.remove('dark'))
  await waitForFiniteAnimations(page)
}

// A scan that lands while a toast fades out measures its half-transparent text.
async function toastsGone(page: Page): Promise<void> {
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15000 })
}

function switcher(page: Page): Locator {
  return page.locator('header button[aria-haspopup="menu"]').first()
}

async function selectFirstOrganization(page: Page): Promise<{ name: string; href: string }> {
  await page.goto('/organizations')
  const link = page.locator('table tbody tr').first().locator('a').first()
  await expect(link).toBeVisible()
  const name = (await link.textContent())?.trim() ?? ''
  const href = (await link.getAttribute('href')) ?? ''
  await switcher(page).click()
  await page.getByRole('menuitem', { name, exact: true }).click()
  await expect(page.getByRole('table')).toBeVisible()
  return { name, href }
}

async function expectFits(page: Page, element: Locator): Promise<void> {
  const box = await element.boundingBox()
  const width = page.viewportSize()?.width ?? 0
  expect(box?.x ?? -1).toBeGreaterThanOrEqual(0)
  expect((box?.x ?? 0) + (box?.width ?? width + 1)).toBeLessThanOrEqual(width)
}

test('a disabled organization is marked everywhere and can be recovered', async ({ page }) => {
  test.slow()
  const { href } = await selectFirstOrganization(page)
  await page.locator(`a[href="${href}"]`).click()
  await page.getByRole('button', { name: 'Edit' }).click()
  await page.getByRole('textbox').fill(LONG_NAME)
  await page.getByRole('button', { name: 'Update Organization' }).click()
  await expect(page.getByRole('heading', { name: LONG_NAME, level: 1 })).toBeVisible()

  let disableRequests = 0
  page.on('request', (request) => {
    if (request.url().endsWith('/disable')) disableRequests += 1
  })
  await page.getByRole('button', { name: 'Disable organization', exact: true }).click()
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Disable organization' })
    .dblclick()
  await expect(page.getByRole('button', { name: 'Re-enable organization' })).toBeFocused()
  expect(disableRequests).toBe(1)
  await toastsGone(page)

  await page.getByRole('link', { name: 'Organizations', exact: true }).click()
  const row = page.getByRole('row').filter({ hasText: LONG_NAME })
  await expect(row.getByText('Disabled', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create Organization' })).toBeDisabled()
  await capture(page, 'list-disabled-row')

  await expect(switcher(page)).toHaveAttribute('title', LONG_NAME)
  for (const dark of [false, true]) {
    await setTheme(page, dark)
    await switcher(page).click()
    const item = page.getByRole('menuitem', { name: /Disabled.*Current/ })
    const fullName = item.getByText(LONG_NAME, { exact: true })
    await expect(fullName).toBeVisible()
    // Readable as lines of text, not squeezed to a word a line by the badges beside it.
    expect((await fullName.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(160)
    expect(await fullName.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
    await item.hover()
    await capture(page, `switcher-disabled-${dark ? 'dark' : 'light'}`, {
      dark,
      within: '[role="menu"]',
    })
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
  }

  await page.getByRole('link', { name: 'Users', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Organization disabled', level: 1 })).toBeVisible()
  await capture(page, 'blocked-dark', { dark: true })
  await setTheme(page, false)
  await capture(page, 'blocked-light')
  await page.setViewportSize(NARROW)
  await capture(page, 'blocked-narrow')
  await page.setViewportSize(WIDE)

  await page.getByRole('link', { name: 'View organization details' }).click()
  await expect(page.getByText('Member access is disabled')).toBeVisible()
  await setTheme(page, true)
  await capture(page, 'detail-disabled-dark', { dark: true })
  await page.getByRole('button', { name: 'Re-enable organization' }).click()
  await expect(
    page.getByRole('button', { name: 'Disable organization', exact: true })
  ).toBeFocused()
  await toastsGone(page)
  await capture(page, 'detail-recovered-dark', { dark: true })
})

test('a disabled organization stays blocked after switching away and back', async ({ page }) => {
  const { name, href } = await selectFirstOrganization(page)
  await page.locator(`a[href="${href}"]`).click()
  await page.getByRole('button', { name: 'Disable organization', exact: true }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Disable organization' }).click()
  await expect(page.getByText('Member access is disabled')).toBeVisible()
  await page.getByRole('link', { name: 'Documents', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Organization disabled', level: 1 })).toBeVisible()

  await switcher(page).click()
  await page.getByRole('menuitem').filter({ hasNotText: name }).first().click()
  await expect(page.getByRole('heading', { name: 'Documents', level: 1 })).toBeVisible()
  await page.getByRole('button', { name: 'Upload Document' }).click()
  await page.getByRole('dialog').getByRole('combobox').click()
  await expect(page.getByRole('option', { name: `${name} (Disabled)` })).toHaveAttribute(
    'aria-disabled',
    'true'
  )
  await capture(page, 'upload-disabled-option', { within: '[role="listbox"]' })
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await switcher(page).click()
  await page.getByRole('menuitem', { name: new RegExp(`${name}.*Disabled`) }).click()
  await expect(page.getByRole('heading', { name: 'Organization disabled', level: 1 })).toBeVisible()
})

test('account confirmation and refusal stay readable in dark mode', async ({ page }) => {
  await page.evaluate(() => localStorage.removeItem('selectedOrganizationId'))
  await enableDarkTheme(page)
  await page.getByRole('button', { name: /Account menu/ }).click()
  await page.getByRole('menuitem', { name: 'Disable my account' }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await capture(page, 'account-confirmation-dark', { dark: true, within: '[role="alertdialog"]' })
  await dialog.getByRole('button', { name: 'Disable my account' }).click()
  await expect(dialog.getByRole('alert')).toContainText('only enabled owner')
  await capture(page, 'account-refused-dark', { dark: true, within: '[role="alertdialog"]' })
})

test('discarded consent is visible on a narrow screen', async ({ page }) => {
  await page.setViewportSize(NARROW)
  const otherPage = await page.context().newPage()
  await otherPage.goto('/')
  await expect(otherPage.getByRole('heading', { name: /dashboard/i })).toBeVisible()
  await page.getByRole('button', { name: /Account menu/ }).click()
  await page.getByRole('menuitem', { name: 'Disable my account' }).click()
  await expect(page.getByRole('alertdialog')).toBeVisible()
  await otherPage.reload()
  await expect(otherPage.getByRole('heading', { name: /dashboard/i })).toBeVisible()
  await expect(page.getByRole('alertdialog')).toBeVisible()

  await otherPage.evaluate(() =>
    localStorage.setItem(
      'mock_auth_user',
      JSON.stringify({ id: 'replacement-actor', email: 'r@example.test', name: 'Replacement' })
    )
  )

  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  const message = page.getByText('Your session changed or could not be verified.', {
    exact: false,
  })
  await expect(message).toBeVisible()
  await expectFits(page, message)
  await capture(page, 'consent-discarded-narrow', { within: 'header' })
  await setTheme(page, true)
  await capture(page, 'consent-discarded-narrow-dark', { dark: true, within: 'header' })
  await page.getByRole('button', { name: 'Dismiss' }).click()
  await expect(message).toHaveCount(0)
  await otherPage.close()
})

async function breakSignOut(page: Page): Promise<() => Promise<void>> {
  await page.evaluate(() => {
    const original = Storage.prototype.removeItem
    const broken = function (this: Storage, key: string) {
      if (key === 'mock_auth_user') throw new Error('Storage is unavailable.')
      original.call(this, key)
    }
    Storage.prototype.removeItem = broken
    Object.assign(window, { repairSignOut: () => (Storage.prototype.removeItem = original) })
  })
  return () =>
    page.evaluate(() => (window as unknown as { repairSignOut: () => void }).repairSignOut())
}

test('a failed sign-out is visible with its retry', async ({ page }) => {
  await page.setViewportSize(NARROW)
  const repair = await breakSignOut(page)
  await page.getByRole('button', { name: /Account menu/ }).click()
  await page.getByRole('menuitem', { name: 'Logout' }).click()

  const retry = page.getByRole('button', { name: 'Retry sign out' })
  await expect(retry).toBeVisible()
  await expect(page.getByRole('status')).toContainText('Storage is unavailable.')
  await expectFits(page, retry)
  await capture(page, 'logout-failed-narrow', { within: 'header' })
  await setTheme(page, true)
  await capture(page, 'logout-failed-narrow-dark', { dark: true, within: 'header' })

  await repair()
  await retry.click()
  await expect(page).toHaveURL(/\/login$/)
})

test('a failed sign-out can be put away to reach the page actions', async ({ page }) => {
  await page.getByRole('link', { name: 'Organizations', exact: true }).click()
  const create = page.getByRole('button', { name: 'Create Organization' })
  await expect(create).toBeVisible()
  const repair = await breakSignOut(page)
  const account = page.getByRole('button', { name: /Account menu/ })
  await account.click()
  await page.getByRole('menuitem', { name: 'Logout' }).click()
  const retry = page.getByRole('button', { name: 'Retry sign out' })
  await expect(retry).toBeVisible()
  await expect(account).toBeFocused()

  await page.keyboard.press('Escape')

  await expect(retry).toHaveCount(0)
  await expect(account).toBeFocused()
  // Playwright refuses to click a control that something else covers.
  await create.click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await repair()
  await account.click()
  await page.getByRole('menuitem', { name: 'Retry sign out' }).click()
  await expect(page).toHaveURL(/\/login$/)
})

test('the organization picker offers account access with visible messages', async ({ page }) => {
  await page.evaluate(() => localStorage.removeItem('selectedOrganizationId'))
  await page.setViewportSize({ width: 700, height: 800 })
  await page.goto('/auth/callback?aal=aal1')
  const picker = page.getByRole('dialog')
  await expect(picker.getByRole('heading', { name: 'Select Organization' })).toBeVisible()
  const account = picker.getByRole('button', { name: /Account menu/ })
  await account.click()
  await page.getByRole('menuitem', { name: 'Disable my account' }).click()
  await expect(page.getByRole('alertdialog')).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(account).toBeFocused()

  await breakSignOut(page)
  await account.click()
  await page.getByRole('menuitem', { name: 'Logout' }).click()
  const retry = picker.getByRole('button', { name: 'Retry sign out' })
  await expect(retry).toBeVisible()
  await expectFits(page, picker.getByText('Storage is unavailable.'))
  await capture(page, 'picker-logout-failed')
  await setTheme(page, true)
  await capture(page, 'picker-logout-failed-dark', { dark: true })
})

test('the welcome screen offers account access', async ({ page }) => {
  await selectFirstOrganization(page)
  await page.setViewportSize(NARROW)
  // Empty the mock in this document, then move in-app: a reload would restore the seed.
  await page.evaluate(async () => {
    const response = await fetch('/api/organizations?page=1&size=100')
    const { items } = (await response.json()) as { items: Array<{ id: string }> }
    for (const item of items) await fetch(`/api/organizations/${item.id}`, { method: 'DELETE' })
    localStorage.removeItem('selectedOrganizationId')
    history.pushState({}, '', '/auth/callback?aal=aal1')
    dispatchEvent(new PopStateEvent('popstate'))
  })
  await expect(page.getByRole('button', { name: 'Create Your First Organization' })).toBeVisible()

  const account = page.getByRole('button', { name: /Account menu/ })
  await account.click()
  await page.getByRole('menuitem', { name: 'Disable my account' }).click()
  await expect(page.getByRole('alertdialog')).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(account).toBeFocused()
  await capture(page, 'welcome-account-narrow')
  await setTheme(page, true)
  await capture(page, 'welcome-account-narrow-dark', { dark: true })
})
