import { expect, test } from '@playwright/test'
import { assertAccessible } from './support/axe.mjs'

// Acceptance: when the session check after a rejected login fails, no rejection is shown yet and
// verification can be retried.
// Acceptance: once the retry finds no session, the form shows the rejection and keeps the
// identifier, without a second message saying the sign-in could not be confirmed.

const EMAIL = 'unverified.person@example.test'

for (const { size, width, height } of [
  { size: 'desktop', width: 1280, height: 720 },
  { size: 'phone', width: 390, height: 844 },
]) {
  test(`rejected login survives a failed session check at ${size} width`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height })
    const inspect = async (name: string) => {
      await assertAccessible(page, `ory-${name}`)
      await page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true })
    }

    await page.goto('/login')
    await page.getByLabel(/e[-\s]?mail/i).fill(EMAIL, { timeout: 20_000 })
    await page.getByLabel(/password/i).fill('wrong-password')
    await page.getByLabel(/password/i).press('Enter')

    const retry = page.getByRole('button', { name: /retry verification/i })
    await expect(retry).toBeVisible()
    await expect(page.getByText(/provided credentials are invalid/i)).toHaveCount(0)
    await inspect(`login-rejected-unverified-${size}`)
    await retry.press('Enter')

    await expect(page.getByRole('alert')).toContainText(/provided credentials are invalid/i)
    await expect(page.getByRole('alert')).toBeFocused()
    await expect(page.getByLabel(/e[-\s]?mail/i)).toHaveValue(EMAIL)
    await expect(page.getByText(/could not be confirmed/i)).toHaveCount(0)
    await inspect(`login-rejected-retried-${size}`)
  })
}
