import { capture, setTheme } from './support/capture'
import { settleRequest } from './support/failing-requests'
import { openConfirmation, openLoneOrganizationPicker } from './support/picker'
import { expect, test } from './utils/fixtures'

// Acceptance criteria. Self-disable lives in memory, so nothing reloads the page over it:
// - A lone organization is not selected while the account message is unread. The waiting screen
//   says what to do, and dismissing the message selects.

const DISCARDED =
  'Your session changed or could not be verified. Check which account is signed in and confirm again.'

test('an invalidated confirmation is read before the lone organization is selected', async ({
  page,
}) => {
  await openLoneOrganizationPicker(page)
  await openConfirmation(page)
  await settleRequest(page, 'fail')
  await expect(page.getByText(/^Selecting /)).toBeVisible()

  // The session moves on while the confirmation is open.
  await page.evaluate(() => {
    localStorage.setItem('auth_session_revision', 'in:elsewhere')
    window.dispatchEvent(new StorageEvent('storage', { key: 'auth_session_revision' }))
  })

  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(page.getByRole('status')).toContainText(DISCARDED)
  await expect(page.getByText(/^Dismiss the account message to continue to /)).toBeVisible()
  await expect(page).toHaveURL(/\/auth\/callback/)
  await capture(page, 'picker-notice-held-light')
  await setTheme(page, true)
  await capture(page, 'picker-notice-held-dark', { dark: true })
  await setTheme(page, false)

  const reloaded = page.waitForEvent('load')
  await page.getByRole('button', { name: 'Dismiss' }).press('Enter')
  await reloaded
  await settleRequest(page, 'pass')
  await expect(page.getByRole('heading', { name: /dashboard/i })).toBeVisible()
  await expect(page.getByRole('button', { name: /Account menu/ })).toBeFocused()
})
