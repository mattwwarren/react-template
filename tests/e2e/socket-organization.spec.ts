import { assertAccessible } from './support/axe.mjs'
import { expect, test } from './utils/fixtures'

// Acceptance criteria:
// - A signed-in client creates a default-namespace socket before an organization is selected.
// - Selecting an organization sends its persisted ID in the next document's Socket.IO auth options.
// - Switching organizations with the keyboard reconnects with the new ID.
// - The open organization menu identifies the selected organization and passes its scoped axe scan.
test('sends the selected organization in each socket handshake', async ({ page }) => {
  await page.evaluate(() => localStorage.removeItem('selectedOrganizationId'))

  await page.route(
    (url) => url.pathname === '/',
    async (route) => {
      const response = await route.fetch()
      const html = await response.text()
      const entry = '<script type="module" src="/src/main.tsx"></script>'
      const observer = '<script type="module" src="/tests/e2e/support/socket-options.ts"></script>'
      expect(html).toContain(entry)

      await route.fulfill({
        response,
        body: html.replace(entry, `${observer}\n    ${entry}`),
      })
    }
  )

  await page.reload()
  await expect
    .poll(() => page.evaluate(() => window.__socketOrganizationIds?.length ?? 0))
    .toBeGreaterThan(0)
  await expect.poll(() => page.evaluate(() => window.__socketOrganizationIds.at(-1))).toBeNull()

  // The switcher renders only after organizations load; until then the user menu is first.
  await expect(
    page.getByRole('banner').getByRole('button', { name: /select organization/i })
  ).toBeVisible()
  const trigger = page.locator('header button[aria-haspopup="menu"]').first()
  await trigger.click()

  const menu = page.locator('[role="menu"]')
  const menuItems = menu.getByRole('menuitem')
  await expect(menu).toBeVisible()
  await expect(menuItems).toHaveCount(5)

  const firstItem = menuItems.nth(0)
  const firstName = (await firstItem.innerText()).trim()
  await firstItem.click()

  await expect(trigger).toContainText(firstName)
  const firstOrgId = await page.evaluate(() => localStorage.getItem('selectedOrganizationId'))
  expect(firstOrgId).toBeTruthy()
  await expect
    .poll(() => page.evaluate(() => window.__socketOrganizationIds.at(-1)))
    .toBe(firstOrgId)

  await trigger.click()
  await expect(menu).toBeVisible()
  const currentItem = menuItems.filter({ hasText: 'Current' })
  await expect(currentItem).toHaveCount(1)
  await expect(currentItem).toContainText(firstName)

  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await trigger.press('Enter')
  await expect(menu).toBeVisible()
  await expect(menuItems.first()).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menuItems.nth(1)).toBeFocused()

  const secondName = (await menuItems.nth(1).innerText()).trim()
  expect(secondName).not.toBe(firstName)
  await page.keyboard.press('Enter')

  await expect(trigger).toContainText(secondName)
  const secondOrgId = await page.evaluate(() => localStorage.getItem('selectedOrganizationId'))
  expect(secondOrgId).toBeTruthy()
  expect(secondOrgId).not.toBe(firstOrgId)
  await expect
    .poll(() => page.evaluate(() => window.__socketOrganizationIds.at(-1)))
    .toBe(secondOrgId)

  await trigger.click()
  await expect(menu).toBeVisible()
  await expect(menuItems.filter({ hasText: 'Current' })).toContainText(secondName)
  await page.screenshot({ path: 'test-results/socket-organization/current-menu.png' })
  await assertAccessible(page, 'socket-organization-current-menu', { within: '[role="menu"]' })
})
