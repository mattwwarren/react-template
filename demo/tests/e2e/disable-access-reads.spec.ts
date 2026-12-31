import type { Locator, Page } from '@playwright/test'
import { capture, setTheme, toastsGone } from './support/capture'
import {
  failRequests,
  failRequestsAfterReload,
  holdRequest,
  settleRequest,
} from './support/failing-requests'
import { selectOrganization } from './support/organization'
import { expect, test } from './utils/fixtures'

// Acceptance criteria:
// - A failed read says what is unavailable and offers Retry, in light and dark.
// - Retry keeps keyboard focus while it runs and when it fails again; on success focus moves to
//   the page.
// - A detail page with data already loaded stays when a later read fails; a denied read
//   withdraws the organization access action.
// - A refused disable that costs the selection says why on the page that replaces the detail.

const REFUSED = { status: 403, detail: 'Insufficient permissions' }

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
  // Excludes "Retrying...", or a retry still in flight would pass for one that had failed.
  const retry = page.getByRole('button', { name: /^Retry(?!ing)/ })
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
  await expect(retry).not.toHaveAttribute('aria-disabled', 'true')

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
  const { href, id } = await selectOrganization(page)
  await page.locator(`a[href="${href}"]`).click()
  await page.getByRole('button', { name: 'Edit' }).click()
  await failRequests(page, { method: 'GET', path: `/api/organizations/${id}`, ...REFUSED })
  await page.getByRole('textbox').fill('Renamed Organization')
  await page.getByRole('button', { name: 'Update Organization' }).click()

  await expect(page.getByRole('alert')).toContainText(
    'Organization details could not be refreshed; showing earlier data'
  )
  await expect(page.getByText('Organization Information', { exact: true })).toBeVisible()
  // The read was denied, so there is no role left to offer the access action on.
  await expect(page.getByRole('button', { name: 'Disable organization', exact: true })).toHaveCount(
    0
  )
  await toastsGone(page, 'Organization updated successfully')
  await captureBothThemes(page, 'detail-kept-unavailable')

  await retryTwice(
    page,
    'detail-kept',
    page.getByRole('heading', { name: 'Renamed Organization', level: 1 })
  )
})

test('a failed first detail read offers a retry that keeps focus', async ({ page }) => {
  test.slow()
  const { name, href, id } = await selectOrganization(page)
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
  await selectOrganization(page)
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

test('a failed picker read offers a retry that keeps focus', async ({ page }) => {
  test.slow()
  await page.evaluate(() => {
    localStorage.removeItem('selectedOrganizationId')
    history.replaceState({}, '', '/auth/callback?aal=aal1')
  })
  await failRequestsAfterReload(page, {
    method: 'GET',
    path: '/api/organizations',
    query: 'size=100',
    ...REFUSED,
  })
  await expect(page.getByRole('alert')).toContainText(REFUSED.detail)
  await captureBothThemes(page, 'picker-unavailable')

  await retryTwice(page, 'picker', page.getByRole('combobox', { name: 'Select organization' }))
})

test('a failed user detail read offers a retry, and a missing user says so', async ({ page }) => {
  test.slow()
  const { id, name } = await page.evaluate(async () => {
    const response = await fetch('/api/users?page=1&size=1')
    const { items } = (await response.json()) as { items: Array<{ id: string; name: string }> }
    return items[0] ?? { id: '', name: '' }
  })
  await navigate(page, '/users/00000000-0000-4000-8000-000000000099')
  await expect(page.getByRole('heading', { name: 'User not found', level: 1 })).toBeVisible()
  await captureBothThemes(page, 'user-not-found')

  await failRequests(page, { method: 'GET', path: `/api/users/${id}`, ...REFUSED })
  await navigate(page, `/users/${id}`)
  await expect(
    page.getByRole('heading', { name: 'User details unavailable', level: 1 })
  ).toBeVisible()
  await captureBothThemes(page, 'user-unavailable')

  await retryTwice(page, 'user', page.getByRole('heading', { name, level: 1 }))
})

test('a refused disable that costs the selection says why', async ({ page }) => {
  const { href, id } = await selectOrganization(page)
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
