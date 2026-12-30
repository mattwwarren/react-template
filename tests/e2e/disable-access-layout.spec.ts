import { capture } from './support/capture'
import { expect, test } from './utils/fixtures'

// Acceptance criteria:
// - At 320x256 CSS px (400% zoom) the refused account confirmation scrolls, so both its title
//   and Cancel can be brought fully into view.

test('a refused confirmation stays reachable at 400% zoom', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 256 })
  await page.getByRole('button', { name: /^Account menu/ }).click()
  await page.getByRole('menuitem', { name: 'Disable my account' }).click()
  const dialog = page.getByRole('alertdialog')
  // The seeded account is the only owner of an enabled organization, so it is refused.
  await dialog.getByRole('button', { name: 'Disable my account' }).click()
  await expect(dialog.getByRole('alert')).toContainText('only enabled owner')

  for (const [part, capturedAs] of [
    [dialog.getByRole('heading', { name: 'Disable my account' }), 'zoomed-refusal-title'],
    [dialog.getByRole('button', { name: 'Cancel' }), 'zoomed-refusal-cancel'],
  ] as const) {
    await part.scrollIntoViewIfNeeded()
    await expect(part).toBeInViewport({ ratio: 1 })
    await capture(page, capturedAs, { within: '[role="alertdialog"]' })
  }
})
