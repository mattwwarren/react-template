import type { Locator, Page } from '@playwright/test'
import { capture, toastsGone } from './support/capture'
import { selectOrganization } from './support/organization'
import { expect, test } from './utils/fixtures'

// Acceptance criteria, at 390px with 100-character names that have no spaces:
// - A confirmation keeps its description and buttons inside the dialog.
// - The organization pages do not scroll sideways, selected or not, or after a confirmed disable.
// - The user page wraps the name and email in its header and information card, does not scroll
//   sideways, and keeps its back link at the 24px target minimum.
// - The user page wraps a member organization's name inside the Organizations card.

const NARROW = { width: 390, height: 844 }
const LONG_NAME = 'Unbroken'.repeat(13).slice(0, 100)
const SPACED_NAME = 'Northern Lights Community Cooperative Research Alliance of the Valleys'
const WIDE = { width: 1280, height: 720 }
const LONG_EMAIL = `${'a'.repeat(60)}@${'b'.repeat(60)}.example`

async function renameSelectedOrganization(page: Page): Promise<void> {
  const { href } = await selectOrganization(page)
  await page.locator(`a[href="${href}"]`).click()
  await page.getByRole('button', { name: 'Edit' }).click()
  await page.getByRole('textbox').fill(LONG_NAME)
  await page.getByRole('button', { name: 'Update Organization' }).click()
  await expect(page.getByRole('heading', { name: LONG_NAME, level: 1 })).toBeVisible()
  await toastsGone(page)
  await page.setViewportSize(NARROW)
}

async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const fits = await page.getByRole('main').evaluate((main) => main.scrollWidth <= main.clientWidth)
  expect(fits).toBe(true)
}

async function expectInside(inner: Locator, outer: Locator): Promise<void> {
  const box = await inner.boundingBox()
  const bounds = await outer.boundingBox()
  expect(box?.x ?? -1).toBeGreaterThanOrEqual(bounds?.x ?? 0)
  expect((box?.x ?? 0) + (box?.width ?? Number.MAX_VALUE)).toBeLessThanOrEqual(
    (bounds?.x ?? 0) + (bounds?.width ?? 0)
  )
}

test('confirmations naming a long organization stay inside the dialog', async ({ page }) => {
  await renameSelectedOrganization(page)

  for (const [action, confirm, name] of [
    ['Disable organization', 'Disable organization', 'long-name-disable'],
    ['Delete', 'Delete', 'long-name-delete'],
  ] as const) {
    await page.getByRole('button', { name: action, exact: true }).click()
    const dialog = page.getByRole('alertdialog')
    await capture(page, name, { within: '[role="alertdialog"]' })
    const description = dialog.getByText(LONG_NAME)
    await expectInside(description, dialog)
    expect(await description.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
    await expectInside(dialog.getByRole('button', { name: confirm, exact: true }), dialog)
    await expectInside(dialog.getByRole('button', { name: 'Cancel' }), dialog)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  }
})

test('a long organization name does not widen its pages', async ({ page }) => {
  await renameSelectedOrganization(page)
  await capture(page, 'long-name-detail')
  await expectNoSidewaysScroll(page)

  // The selection is lost without a reload, which would restore the seeded name.
  await page.evaluate(() => {
    localStorage.removeItem('selectedOrganizationId')
    dispatchEvent(new StorageEvent('storage', { key: 'selectedOrganizationId' }))
  })
  await expect(page.getByRole('button', { name: 'Select organization', exact: true })).toBeVisible()
  await capture(page, 'long-name-unselected')
  await expectNoSidewaysScroll(page)
})

test('a disabled long organization name wraps in its status line', async ({ page }) => {
  await renameSelectedOrganization(page)
  await page.getByRole('button', { name: 'Disable organization', exact: true }).click()
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Disable organization', exact: true })
    .click()
  const status = page.getByText(`${LONG_NAME} disabled.`)
  await expect(status).toBeVisible()
  await toastsGone(page)
  await status.scrollIntoViewIfNeeded()
  await capture(page, 'long-name-disabled')
  await expectNoSidewaysScroll(page)
})

test('a long organization name wraps on a member\u2019s user page', async ({ page }) => {
  await renameSelectedOrganization(page)
  // Followed in the app: a reload would restore the seeded name.
  await page.getByRole('main').locator('a[href^="/users/"]').first().click()
  const membership = page.getByRole('main').getByRole('link', { name: LONG_NAME, exact: true })
  await expect(membership).toBeVisible()
  await membership.scrollIntoViewIfNeeded()
  await capture(page, 'long-name-membership')
  await expectNoSidewaysScroll(page)
  await expectInside(membership, page.getByRole('main'))
  expect(await membership.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
})

async function renameFirstUser(page: Page, name: string, email: string): Promise<void> {
  await page.setViewportSize(WIDE)
  await page.getByRole('button', { name: 'Edit' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(/name/i).fill(name)
  await dialog.getByLabel(/email/i).fill(email)
  await dialog.locator('button[type="submit"]').click()
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
  await toastsGone(page)
  await page.setViewportSize(NARROW)
}

test('a long user name and email wrap beside a full-size back link', async ({ page }) => {
  await page.goto('/users')
  await page.locator('table tbody tr').first().locator('a').first().click()
  const back = page.getByRole('link', { name: 'Back to users' })
  // A short address lets the row shrink, which is what squeezes the link; unbroken text does not.
  for (const [name, email, capturedAs] of [
    [SPACED_NAME, 'a@b.example', 'long-name-user-words'],
    [LONG_NAME, LONG_EMAIL, 'long-name-user'],
  ] as const) {
    await renameFirstUser(page, name, email)
    await capture(page, capturedAs)

    expect((await back.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(24)
    const heading = page.getByRole('heading', { name, level: 1 })
    // The header's address comes before the same one in the information card.
    const address = page.getByRole('main').getByText(email, { exact: true }).first()
    for (const text of [heading, address]) {
      await expectInside(text, page.getByRole('main'))
      expect(await text.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
    }
    await expectNoSidewaysScroll(page)
  }
})
