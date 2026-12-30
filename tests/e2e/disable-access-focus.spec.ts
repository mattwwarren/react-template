import type { Page } from '@playwright/test'
import { capture, toastsGone } from './support/capture'
import { failRequests, holdRequest, settleRequest } from './support/failing-requests'
import { selectOrganization } from './support/organization'
import { expect, test } from './utils/fixtures'

// Acceptance criteria:
// - The confirm button keeps keyboard focus while its request is held and after it is refused.
// - Escape does not close a confirmation whose Cancel is inert.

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
