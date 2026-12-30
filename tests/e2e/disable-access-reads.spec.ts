import type { Locator, Page } from '@playwright/test'
import { capture, setTheme, toastsGone } from './support/capture'
import {
  failRequests,
  failRequestsAfterReload,
  holdRequest,
  settleRequest,
} from './support/failing-requests'
import { expect, test } from './utils/fixtures'

// Acceptance criteria:
// - A failed read says what is unavailable and offers Retry, in light and dark.
// - Retry keeps keyboard focus while it runs and when it fails again; on success focus moves to
//   the page.
// - A detail page with data already loaded stays when a later read fails.
// - A refused disable that costs the selection says why on the page that replaces the detail.

const REFUSED = { status: 403, detail: 'Insufficient permissions' }

async function selectFirstOrganization(
  page: Page
): Promise<{ name: string; href: string; id: string }> {
  await page.goto('/organizations')
  const link = page.locator('table tbody tr').first().locator('a').first()
  await expect(link).toBeVisible()
  const name = (await link.textContent())?.trim() ?? ''
  const href = (await link.getAttribute('href')) ?? ''
  await page.locator('header button[aria-haspopup="menu"]').first().click()
  // Switching reloads the document, and the table is on screen both before and after.
  const reloaded = page.waitForEvent('load')
  await page.getByRole('menuitem', { name, exact: true }).click()
  await reloaded
  await expect(page.getByRole('table')).toBeVisible()
  return { name, href, id: href.split('/').at(-1) ?? '' }
}

/** Move within the app: a reload would drop the failing request, and a hover would prefetch. */
async function navigate(page: Page, path: string): Promise<void> {
  await page.evaluate((target) => {
    history.pushState({}, '', target)
    dispatchEvent(new PopStateEvent('popstate'))
  }, path)
}

async function captureBothThemes(page: Page, name: string): Promise<void> {
  await capture(page, `${name}-light`)
  await setTheme(page, true)
  await capture(page, `${name}-dark`, { dark: true })
  await setTheme(page, false)
}

/** Retry from the keyboard: fail once more, then succeed. */
async function retryTwice(page: Page, name: string, landing: Locator): Promise<void> {
  const retry = page.getByRole('button', { name: /^Retry/ })
  const pending = page.getByRole('button', { name: /^Retrying/ })

  await holdRequest(page)
  await retry.focus()
  await page.keyboard.press('Enter')
  await expect(pending).toBeFocused()
  await expect(pending).toHaveAttribute('aria-disabled', 'true')
  await captureBothThemes(page, `${name}-retrying`)
  await pending.focus()
  await settleRequest(page, 'fail')
  await expect(retry).toBeFocused()

  await holdRequest(page)
  await page.keyboard.press('Enter')
  await expect(pending).toBeFocused()
  await settleRequest(page, 'pass')
  await expect(landing).toBeFocused()
  await expect(page.getByRole('button', { name: /^Retr/ })).toHaveCount(0)
  await capture(page, `${name}-recovered`)
}

test('a failed list read offers a retry that keeps focus', async ({ page }) => {
  await failRequests(page, { method: 'GET', path: '/api/users', ...REFUSED })
  await page.getByRole('link', { name: 'Users', exact: true }).click()
  // The Dashboard reads users too, and stays up until the Users page has loaded.
  await expect(page.getByRole('heading', { name: 'Users', level: 1 })).toBeVisible()
  await expect(page.getByRole('alert')).toContainText(REFUSED.detail)
  await captureBothThemes(page, 'users-unavailable')

  await retryTwice(page, 'users', page.getByRole('heading', { name: 'Users', level: 1 }))
})

test('a loaded detail page is kept when a later read fails', async ({ page }) => {
  test.slow()
  const { href, id } = await selectFirstOrganization(page)
  await page.locator(`a[href="${href}"]`).click()
  await page.getByRole('button', { name: 'Edit' }).click()
  await failRequests(page, { method: 'GET', path: `/api/organizations/${id}`, ...REFUSED })
  await page.getByRole('textbox').fill('Renamed Organization')
  await page.getByRole('button', { name: 'Update Organization' }).click()

  await expect(page.getByRole('alert')).toContainText('Organization details unavailable')
  await expect(page.getByText('Organization Information', { exact: true })).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Disable organization', exact: true })
  ).toHaveAttribute('aria-disabled', 'true')
  await toastsGone(page)
  await captureBothThemes(page, 'detail-kept-unavailable')

  await retryTwice(
    page,
    'detail-kept',
    page.getByRole('heading', { name: 'Renamed Organization', level: 1 })
  )
})

test('a failed first detail read offers a retry that keeps focus', async ({ page }) => {
  test.slow()
  const { name, href, id } = await selectFirstOrganization(page)
  await failRequests(page, { method: 'GET', path: `/api/organizations/${id}`, ...REFUSED })
  await navigate(page, href)
  await expect(
    page.getByRole('heading', { name: 'Organization details unavailable', level: 1 })
  ).toBeVisible()
  await captureBothThemes(page, 'detail-unavailable')

  await retryTwice(page, 'detail-first', page.getByRole('heading', { name, level: 1 }))
})

test('a failed first access check offers a retry that keeps focus', async ({ page }) => {
  test.slow()
  await selectFirstOrganization(page)
  await failRequestsAfterReload(page, {
    method: 'GET',
    path: '/api/organizations',
    query: 'size=100',
    ...REFUSED,
  })
  await expect(
    page.getByRole('heading', { name: 'Organization access unavailable', level: 1 })
  ).toBeVisible()
  await captureBothThemes(page, 'gate-unavailable')

  await retryTwice(page, 'gate', page.getByRole('main'))
})

test('a refused disable that costs the selection says why', async ({ page }) => {
  const { href, id } = await selectFirstOrganization(page)
  await page.locator(`a[href="${href}"]`).click()
  const explanation = 'Insufficient organization permissions.'
  await failRequests(page, {
    method: 'POST',
    path: `/api/organizations/${id}/disable`,
    status: 403,
    detail: explanation,
  })
  await page.getByRole('button', { name: 'Disable organization', exact: true }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Disable organization' }).click()

  await expect(page.getByRole('button', { name: 'Select organization', exact: true })).toBeVisible()
  const notice = page.getByRole('alert').filter({ hasText: explanation })
  await expect(notice).toBeFocused()
  await toastsGone(page)
  await captureBothThemes(page, 'refusal-notice')
})
