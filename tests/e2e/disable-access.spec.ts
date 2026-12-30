import { assertAccessible } from './support/axe.mjs'
import { capture, setTheme } from './support/capture'
import { failRequestsAfterReload, settleRequest } from './support/failing-requests'
import { selectOrganization, switchOrganization } from './support/organization'
import { enableDarkTheme, expectScheme, waitForFiniteAnimations } from './support/theme'
import { expect, test } from './utils/fixtures'

// Acceptance criteria:
// - A selected organization owner can disable the organization from its detail page.
// - The confirmation names the organization and explains member access and owner recovery.
// - Cancel starts focused and returns focus without sending a request.
// - Confirmed disable shows the disabled state; the owner can re-enable it from detail.
// - Account disable is available without organization selection, reports server refusal,
//   and signs out only after a successful 204.
// - Session changes invalidate open account consent before a POST.
// - A confirmation lost because the page replaced the account menu says so, and sends nothing.

test('owner can disable an organization after selecting it', async ({ page }) => {
  await page.goto('/organizations')
  await expect(page.getByRole('table')).toBeVisible()
  await page.waitForSelector('table tbody tr')

  const organizationLink = page.locator('table tbody tr').first().locator('a').first()
  const organizationName = (await organizationLink.textContent())?.trim() ?? ''
  await switchOrganization(page, organizationName)
  await expect(page.getByRole('table')).toBeVisible()

  const selectedLink = page.locator('table tbody tr').first().locator('a').first()
  const organizationUrl = await selectedLink.getAttribute('href')
  await selectedLink.click()
  await expect(page.getByRole('heading', { name: organizationName, level: 1 })).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Disable organization', exact: true })
  ).toBeVisible()
  await waitForFiniteAnimations(page)
  await expectScheme(page, false)
  await page.screenshot({ path: 'test-results/disable-access/owner-detail.png' })
  await assertAccessible(page, 'disable-access-owner-detail')

  await page.getByRole('button', { name: 'Disable organization', exact: true }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('heading', { name: 'Disable organization' })).toBeVisible()
  await expect(dialog).toContainText(
    `Disabling ${organizationName} will prevent members from accessing its resources. Data and memberships will be kept. Enabled owners can still find and re-enable the organization.`
  )
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await waitForFiniteAnimations(page)
  await expectScheme(page, false)
  await page.screenshot({ path: 'test-results/disable-access/confirm-disable.png' })
  await assertAccessible(page, 'disable-access-confirm-disable', { within: '[role="alertdialog"]' })

  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(
    page.getByRole('button', { name: 'Disable organization', exact: true })
  ).toBeFocused()
  expect(organizationUrl).toMatch(/^\/organizations\//)
})

test('organization disable dialog remains readable in dark mode', async ({ page }) => {
  await page.goto('/organizations')
  await expect(page.getByRole('table')).toBeVisible()
  await page.waitForSelector('table tbody tr')
  const organizationName =
    (await page.locator('table tbody tr').first().locator('a').first().textContent())?.trim() ?? ''
  await switchOrganization(page, organizationName)
  await expect(page.getByRole('table')).toBeVisible()
  await enableDarkTheme(page)
  await expectScheme(page, true)
  await page.locator('table tbody tr').first().locator('a').first().click()
  await expect(page.getByRole('heading', { name: organizationName, level: 1 })).toBeVisible()
  await page.getByRole('button', { name: 'Disable organization', exact: true }).click()
  await expect(page.getByRole('alertdialog')).toBeVisible()
  await waitForFiniteAnimations(page)
  await expectScheme(page, true)
  await page.screenshot({ path: 'test-results/disable-access/confirm-disable-dark.png' })
  await assertAccessible(page, 'disable-access-confirm-disable-dark', {
    within: '[role="alertdialog"]',
  })
})

test('owner can disable and re-enable the organization from detail', async ({ page }) => {
  await page.goto('/organizations')
  await expect(page.getByRole('table')).toBeVisible()
  await page.waitForSelector('table tbody tr')
  const organizationLink = page.locator('table tbody tr').first().locator('a').first()
  const organizationName = (await organizationLink.textContent())?.trim() ?? ''
  const organizationId = (await organizationLink.getAttribute('href'))?.split('/').at(-1) ?? ''
  await switchOrganization(page, organizationName)
  await expect(page.getByRole('table')).toBeVisible()
  await page.locator(`a[href="/organizations/${organizationId}"]`).click()
  await expect(page.getByRole('heading', { name: organizationName, level: 1 })).toBeVisible()

  const organizationRequests: Array<{ url: string; selected: string | undefined }> = []
  page.on('request', (request) => {
    if (request.url().includes(`/organizations/${organizationId}/disable`)) {
      void request.allHeaders().then((headers) => {
        organizationRequests.push({
          url: request.url(),
          selected: headers['x-selected-org'],
        })
      })
    }
  })

  await page.getByRole('button', { name: 'Disable organization', exact: true }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('button', { name: 'Disable organization' })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')

  await expect(page.getByText('Member access is disabled')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Re-enable organization' })).toBeFocused()
  await page.setViewportSize({ width: 390, height: 844 })
  const disabledTrigger = page.getByRole('button', { name: /Disabled/ })
  await expect(disabledTrigger).toContainText('Disabled')
  await expect(page.getByRole('button', { name: /Account menu/ })).toBeVisible()
  await waitForFiniteAnimations(page)
  await expectScheme(page, false)
  await page.screenshot({ path: 'test-results/disable-access/organization-disabled-narrow.png' })
  await assertAccessible(page, 'disable-access-organization-disabled')
  await expect.poll(() => organizationRequests.length).toBe(1)
  expect(organizationRequests[0]).toEqual({
    url: expect.stringContaining(`/organizations/${organizationId}/disable`),
    selected: organizationId,
  })

  await page.getByRole('button', { name: 'Re-enable organization' }).click()
  await expect(
    page.getByRole('button', { name: 'Disable organization', exact: true })
  ).toBeFocused()
  await waitForFiniteAnimations(page)
  await expectScheme(page, false)
  await page.screenshot({ path: 'test-results/disable-access/organization-restored.png' })
  await assertAccessible(page, 'disable-access-organization-restored')
})

test('dashboard total includes disabled organizations still discoverable to the owner', async ({
  page,
}) => {
  await page.goto('/organizations')
  await expect(page.getByRole('table')).toBeVisible()
  await page.waitForSelector('table tbody tr')

  const rows = page.locator('table tbody tr')
  const ownerLink = rows.nth(0).locator('a').first()
  const ownerName = (await ownerLink.textContent())?.trim() ?? ''
  const ownerId = (await ownerLink.getAttribute('href'))?.split('/').at(-1) ?? ''
  const otherName = (await rows.nth(1).locator('a').first().textContent())?.trim() ?? ''

  await switchOrganization(page, ownerName)
  await expect(page.getByRole('table')).toBeVisible()
  await page.locator(`a[href="/organizations/${ownerId}"]`).click()
  await expect(page.getByRole('heading', { name: ownerName, level: 1 })).toBeVisible()
  await page.getByRole('button', { name: 'Disable organization', exact: true }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Disable organization' }).click()
  await expect(page.getByText('Member access is disabled')).toBeVisible()

  await switchOrganization(page, otherName)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: /dashboard/i })).toBeVisible()
  await expect(page.locator('.animate-pulse')).toHaveCount(0)

  const organizationCard = page
    .getByText('Discoverable organizations', { exact: true })
    .locator('..')
    .locator('..')
  await expect(organizationCard.getByText('5', { exact: true })).toBeVisible()
  await expect(
    organizationCard.getByText('Includes disabled organizations available to owners')
  ).toBeVisible()
})

test('account disable is available without organization selection and shows the server refusal', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: /dashboard/i })).toBeVisible()
  await page.evaluate(() => localStorage.removeItem('selectedOrganizationId'))
  await page.reload()
  await expect(page.getByRole('heading', { name: /dashboard/i })).toBeVisible()

  let selectedHeader: string | undefined
  page.on('request', (request) => {
    if (request.url().includes('/users/me/disable')) {
      void request.allHeaders().then((headers) => {
        selectedHeader = headers['x-selected-org']
      })
    }
  })
  await page.locator('header button[aria-haspopup="menu"]').last().click()
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitem', { name: 'Disable my account' })).toBeVisible()
  await menu.getByRole('menuitem', { name: 'Disable my account' }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText(
    'Disabling your account will sign you out and prevent you from accessing this application through any of your linked identities. You cannot undo this action.'
  )
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await waitForFiniteAnimations(page)
  await expectScheme(page, false)
  await page.screenshot({ path: 'test-results/disable-access/account-confirmation.png' })
  await assertAccessible(page, 'disable-access-account-confirmation', {
    within: '[role="alertdialog"]',
  })
  await dialog.getByRole('button', { name: 'Disable my account' }).click()
  await expect(dialog).toContainText(
    'Cannot disable account while you are the only enabled owner of an enabled organization. Assign another enabled owner or disable that organization first.'
  )
  await expect.poll(() => selectedHeader).toBeUndefined()
  await waitForFiniteAnimations(page)
  await expectScheme(page, false)
  await page.screenshot({ path: 'test-results/disable-access/account-refused.png' })
  await assertAccessible(page, 'disable-access-account-refused', {
    within: '[role="alertdialog"]',
  })
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible()
})

test('another tab invalidates account consent before submission', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: /dashboard/i })).toBeVisible()
  await page.evaluate(() => localStorage.removeItem('selectedOrganizationId'))
  await page.reload()
  await expect(page.getByRole('heading', { name: /dashboard/i })).toBeVisible()

  let disableRequests = 0
  page.on('request', (request) => {
    if (request.url().includes('/users/me/disable')) disableRequests += 1
  })
  const otherPage = await page.context().newPage()
  await otherPage.goto('/')
  await expect(otherPage.getByRole('heading', { name: /dashboard/i })).toBeVisible()
  await page.locator('header button[aria-haspopup="menu"]').last().click()
  await page.getByRole('menuitem', { name: 'Disable my account' }).click()
  await expect(page.getByRole('alertdialog')).toBeVisible()
  // Another tab restoring the same session is not a change.
  await otherPage.reload()
  await expect(otherPage.getByRole('heading', { name: /dashboard/i })).toBeVisible()
  await expect(page.getByRole('alertdialog')).toBeVisible()

  await otherPage.evaluate(() => {
    localStorage.setItem(
      'mock_auth_user',
      JSON.stringify({
        id: 'replacement-actor',
        email: 'replacement@example.test',
        name: 'Replacement',
      })
    )
  })

  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(page.getByRole('status')).toContainText(
    'Your session changed or could not be verified. Check which account is signed in and confirm again.'
  )
  expect(disableRequests).toBe(0)
  await otherPage.close()
})

test('account consent opened while organizations load is discarded out loud', async ({ page }) => {
  let disableRequests = 0
  page.on('request', (request) => {
    if (request.url().includes('/users/me/disable')) disableRequests += 1
  })
  await page.evaluate(() => {
    localStorage.removeItem('selectedOrganizationId')
    history.replaceState({}, '', '/auth/callback?aal=aal1')
  })
  // The status is never used: the held read is released to the mock backend.
  await failRequestsAfterReload(page, {
    method: 'GET',
    path: '/api/organizations',
    query: 'size=100',
    status: 503,
    detail: 'Unused',
    held: true,
  })
  await expect(page.getByText('Loading organizations...')).toBeVisible()
  await page.getByRole('button', { name: /Account menu/ }).press('Enter')
  await page.getByRole('menuitem', { name: 'Disable my account' }).press('Enter')
  await expect(page.getByRole('alertdialog')).toBeVisible()

  await settleRequest(page, 'pass')

  await expect(page.getByRole('heading', { name: 'Select Organization' })).toBeVisible()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(page.getByRole('status')).toContainText(
    'Your session changed or could not be verified. Check which account is signed in and confirm again.'
  )
  await expect(page.getByRole('combobox', { name: 'Select organization' })).toBeFocused()
  await capture(page, 'picker-consent-discarded-light')
  await setTheme(page, true)
  await capture(page, 'picker-consent-discarded-dark', { dark: true })
  expect(disableRequests).toBe(0)
})

test('a non-owner sees no organization access action', async ({ page }) => {
  const { name, href } = await selectOrganization(page, 1)
  await page.locator(`a[href="${href}"]`).click()
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
  await expect(page.getByText('Users who belong to this organization')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Disable organization' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Re-enable organization' })).toHaveCount(0)
})

test('disabling the account after its only owned organization signs out to login', async ({
  page,
}) => {
  const { name, href } = await selectOrganization(page, 0)
  await page.locator(`a[href="${href}"]`).click()
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
  await page.getByRole('button', { name: 'Disable organization', exact: true }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Disable organization' }).click()
  await expect(page.getByText('Member access is disabled')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Re-enable organization' })).toBeVisible()

  let disableRequests = 0
  page.on('request', (request) => {
    if (request.url().includes('/users/me/disable')) disableRequests += 1
  })
  await page.getByRole('button', { name: /Account menu/ }).click()
  await page.getByRole('menuitem', { name: 'Disable my account' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Disable my account' }).click()

  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible()
  expect(disableRequests).toBe(1)
})

test('logout in another tab discards account consent without a POST', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: /dashboard/i })).toBeVisible()

  let disableRequests = 0
  page.on('request', (request) => {
    if (request.url().includes('/users/me/disable')) disableRequests += 1
  })
  const otherPage = await page.context().newPage()
  await otherPage.goto('/')
  await expect(otherPage.getByRole('heading', { name: /dashboard/i })).toBeVisible()
  await page.getByRole('button', { name: /Account menu/ }).click()
  await page.getByRole('menuitem', { name: 'Disable my account' }).click()
  await expect(page.getByRole('alertdialog')).toBeVisible()
  await otherPage.reload()
  await expect(otherPage.getByRole('heading', { name: /dashboard/i })).toBeVisible()
  await expect(page.getByRole('alertdialog')).toBeVisible()

  await otherPage.getByRole('button', { name: /Account menu/ }).click()
  await otherPage.getByRole('menuitem', { name: 'Logout' }).click()
  await expect(otherPage).toHaveURL(/\/login$/)

  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(page).toHaveURL(/\/login$/)
  await page.getByRole('button', { name: /sign in/i }).click()
  await expect(page.getByRole('button', { name: /Account menu/ })).toBeVisible()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  expect(disableRequests).toBe(0)
  await otherPage.close()
})
