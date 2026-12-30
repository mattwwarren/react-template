import type { Locator, Page } from '@playwright/test'
import { capture, toastsGone } from './support/capture'
import { selectOrganization } from './support/organization'
import { expect, test } from './utils/fixtures'

// Acceptance criteria, at 390px with 100-character names that have no spaces:
// - A confirmation keeps its description and buttons inside the dialog.

const NARROW = { width: 390, height: 844 }
const LONG_NAME = 'Unbroken'.repeat(13).slice(0, 100)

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
