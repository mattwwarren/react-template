import { capture, setTheme } from './support/capture'
import { failRequestsAfterReload, settleRequest } from './support/failing-requests'
import { openConfirmation, openLoadingPicker, openLoneOrganizationPicker } from './support/picker'
import { expect, test } from './utils/fixtures'

// Acceptance criteria. Self-disable lives in memory, so nothing reloads the page over it:
// - A lone organization is not selected while the account message is unread. The waiting screen
//   says what to do, and dismissing the message selects.
// - With several organizations, none can be selected while the disable request is unanswered, and
//   a status says why. The refusal is shown and selection works once it is answered.

const DISCARDED =
  'Your session changed or could not be verified. Check which account is signed in and confirm again.'
const EXPLANATION = 'Assign another enabled owner first.'
const PAUSED = 'Organization selection is paused until the account disable is finished.'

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

test('no organization can be selected while the disable request is unanswered', async ({
  page,
}) => {
  await failRequestsAfterReload(page, {
    method: 'POST',
    path: '/api/users/me/disable',
    status: 409,
    detail: EXPLANATION,
    held: true,
  })
  await expect(page.getByRole('heading', { name: /dashboard/i })).toBeVisible()
  await openLoadingPicker(page)
  await openConfirmation(page)
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Disable my account' })
    .press('Enter')

  await settleRequest(page, 'pass', '/api/organizations')

  await expect(page.getByRole('heading', { name: 'Select Organization' })).toBeVisible()
  const select = page.getByRole('combobox', { name: 'Select organization' })
  await expect(select).toBeDisabled()
  await expect(page.getByRole('status').filter({ hasText: PAUSED })).toBeVisible()
  await capture(page, 'picker-selection-paused-light')
  await setTheme(page, true)
  await capture(page, 'picker-selection-paused-dark', { dark: true })

  await settleRequest(page, 'fail', '/api/users/me/disable')

  await expect(page.getByRole('status').filter({ hasText: EXPLANATION })).toBeVisible()
  await expect(select).toBeEnabled()
  await expect(page.getByText(PAUSED)).toHaveCount(0)
})
