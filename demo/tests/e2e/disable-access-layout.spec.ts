import { capture, toastsGone } from './support/capture'
import { selectOrganization } from './support/organization'
import { expect, test } from './utils/fixtures'

// Acceptance criteria:
// - At 320x256 CSS px (400% zoom) the refused account confirmation scrolls, so both its title
//   and Cancel can be brought fully into view.
// - On a wide screen the organization detail cards sit side by side, the member list taking the
//   wider column. At 390px they stack and the page does not scroll sideways.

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

test('the organization detail cards sit side by side on a wide screen', async ({ page }) => {
  const { href } = await selectOrganization(page)
  await page.locator(`a[href="${href}"]`).click()
  const information = page.getByText('Organization Information', { exact: true })
  const members = page.getByText('Members', { exact: true })
  await expect(members).toBeVisible()
  await toastsGone(page)

  const boxes = async () => {
    const left = await information.boundingBox()
    const right = await members.boundingBox()
    if (!left || !right) throw new Error('Both card titles must be rendered')
    return { left, right }
  }
  const wide = await boxes()
  expect(Math.abs(wide.right.y - wide.left.y)).toBeLessThanOrEqual(4)
  expect(wide.right.x).toBeGreaterThanOrEqual(wide.left.x + wide.left.width)
  await capture(page, 'detail-wide')

  await page.setViewportSize({ width: 390, height: 844 })
  const narrow = await boxes()
  expect(narrow.right.y).toBeGreaterThan(narrow.left.y + narrow.left.height)
  const main = page.getByRole('main')
  expect(await main.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
  await capture(page, 'detail-narrow')
})
