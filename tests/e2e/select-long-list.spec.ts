import { type Page, test } from '@playwright/test'
import { assertAccessible } from './support/axe.mjs'
import { expect } from './utils/fixtures'

// Acceptance criteria, for each organization select with more options than fit on screen:
// - the open listbox stays inside the viewport;
// - the last option is reachable from the keyboard and shows on screen.

const LAST_NAME = 'Long list organization 40'

// Adds organizations through the shared MSW handlers, then signs in. Their state lives in the page, so
// everything after this navigates client-side; a reload would restore the seeded dataset. Seeding comes
// before sign-in so that no organization list is cached yet.
async function seedOrganizationsAndSignIn(page: Page) {
  await page.goto('/login')
  await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible()
  const failures = await page.evaluate(async () => {
    let failed = 0
    for (let index = 1; index <= 40; index += 1) {
      const response = await fetch('/api/organizations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: `Long list organization ${index}` }),
      })
      if (!response.ok) failed += 1
    }
    return failed
  })
  expect(failures).toBe(0)
  await page.getByRole('button', { name: /sign in/i }).click()
  await expect(page).toHaveURL('/')
}

async function expectListboxFitsAndReachesEnd(page: Page, label: string) {
  const listbox = page.getByRole('listbox')
  await expect(listbox).toBeVisible()

  const viewport = page.viewportSize()
  expect(viewport).not.toBeNull()
  const height = viewport?.height ?? 0
  // Polled: the open animation scales the box before it settles.
  await expect
    .poll(async () => {
      const box = await listbox.boundingBox()
      return box !== null && box.y >= 0 && box.y + box.height <= height
    })
    .toBe(true)

  await page.keyboard.press('End')
  const last = page.getByRole('option', { name: new RegExp(LAST_NAME) })
  await expect(last).toBeFocused()
  await expect(last).toBeInViewport({ ratio: 1 })

  await page.screenshot({ path: `test-results/select-long-list/${label}.png` })
  await assertAccessible(page, label, { within: '[role="listbox"]' })
}

test.describe('Long organization select', () => {
  test('upload dialog', async ({ page }) => {
    await seedOrganizationsAndSignIn(page)
    await page.getByRole('link', { name: 'Documents', exact: true }).click()
    await page.getByRole('button', { name: /upload document/i }).click()
    await page.getByRole('dialog').getByRole('combobox').click()

    await expectListboxFitsAndReachesEnd(page, 'documents-upload-select-long')
  })

  test('organization picker', async ({ page }) => {
    await seedOrganizationsAndSignIn(page)
    // The picker only shows on the sign-in callback with no organization selected.
    await page.evaluate(() => {
      localStorage.removeItem('selectedOrganizationId')
      history.pushState({}, '', '/auth/callback?aal=aal1')
      dispatchEvent(new PopStateEvent('popstate'))
    })
    await page.getByRole('combobox', { name: 'Select organization' }).click()

    await expectListboxFitsAndReachesEnd(page, 'organization-picker-select-long')
  })
})
