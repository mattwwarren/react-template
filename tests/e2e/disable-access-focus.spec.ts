import type { Page } from '@playwright/test'
import { capture, toastsGone } from './support/capture'
import { failRequests, holdRequest, settleRequest } from './support/failing-requests'
import { selectOrganization } from './support/organization'
import { expect, test } from './utils/fixtures'

// Acceptance criteria:
// - The confirm button keeps keyboard focus while its request is held and after it is refused.
// - Escape does not close a confirmation whose Cancel is inert.
// - A denied read that removes the detail page's focused button moves focus to the new heading.

/** Confirm from the keyboard with the request held, then refuse it. */
async function refuseHeldConfirmation(page: Page, action: string, name: string): Promise<void> {
  const dialog = page.getByRole('alertdialog')
  const confirm = dialog.getByRole('button', { name: action })
  const pending = dialog.getByRole('button', { name: 'Disabling...' })

  await holdRequest(page)
  await confirm.focus()
  await page.keyboard.press('Enter')
  await expect(pending).toBeFocused()
  await expect(pending).toHaveAttribute('aria-disabled', 'true')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await capture(page, `${name}-pending`, { within: '[role="alertdialog"]' })

  await settleRequest(page, 'fail')
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(confirm).toBeFocused()
  await toastsGone(page)
  await capture(page, `${name}-refused`, { within: '[role="alertdialog"]' })
}

test('a refused organization disable keeps focus on the confirm button', async ({ page }) => {
  const { href, id } = await selectOrganization(page)
  await page.locator(`a[href="${href}"]`).click()
  await page.getByRole('button', { name: 'Disable organization', exact: true }).click()
  await failRequests(page, {
    method: 'POST',
    path: `/api/organizations/${id}/disable`,
    status: 409,
    detail: 'Access is being changed elsewhere.',
  })

  await refuseHeldConfirmation(page, 'Disable organization', 'focus-organization')
})

test('a refused account disable keeps focus on the confirm button', async ({ page }) => {
  await page.getByRole('button', { name: /Account menu/ }).click()
  await page.getByRole('menuitem', { name: 'Disable my account' }).click()
  await failRequests(page, {
    method: 'POST',
    path: '/api/users/me/disable',
    status: 409,
    detail: 'Assign another enabled owner first.',
  })

  await refuseHeldConfirmation(page, 'Disable my account', 'focus-account')
})

test('a denied read that removes the focused button moves focus to the heading', async ({
  page,
}) => {
  const { href, id } = await selectOrganization(page)
  await page.locator(`a[href="${href}"]`).click()
  await page.getByRole('button', { name: 'Edit' }).click()
  const read = { method: 'GET', path: `/api/organizations/${id}`, status: 403 } as const
  // Keeps the selection, so the page stays and offers Retry.
  await failRequests(page, { ...read, detail: 'Insufficient permissions' })
  await page.getByRole('button', { name: 'Update Organization' }).click()
  const retry = page.getByRole('button', { name: /^Retry(?!ing)/ })
  await expect(retry).toBeVisible()
  await toastsGone(page, 'Organization updated successfully')

  // Naming the organization makes the client drop the selection, and the detail page with it.
  await failRequests(page, { ...read, detail: 'Organization access denied' })
  await retry.focus()
  await page.keyboard.press('Enter')

  await expect(page.getByRole('button', { name: 'Select organization', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Organization details', level: 1 })).toBeFocused()
  await capture(page, 'focus-selection-lost')
})
