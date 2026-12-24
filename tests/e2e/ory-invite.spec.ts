import { expect, test } from '@playwright/test'
import {
  attachConsoleCapture,
  inspect,
  SYNTHETIC,
  trackOryRequests,
  VIEWPORTS,
} from './support/ory'

// Acceptance: invite-only mode hides registration, rejects direct registration routes, and preserves safe login feedback.
for (const { size, width, height } of VIEWPORTS) {
  test(`invite-only login hides registration at ${size} width`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height })
    const requests = trackOryRequests(page)
    await page.goto('/login')

    await expect(page.getByRole('heading', { name: /sign in/i })).toBeVisible()
    await expect(page.getByRole('link', { name: /create account/i })).toHaveCount(0)
    await expect(page.getByRole('link', { name: /register|sign up/i })).toHaveCount(0)
    await inspect(page, testInfo, `invite-only-login-${size}`)

    await page.goto('/registration')
    await expect(page.getByRole('heading', { name: /registration unavailable/i })).toBeVisible()
    await expect.poll(() => requests.registrationFlowRequests).toBe(0)
    await inspect(page, testInfo, `invite-only-registration-blocked-${size}`)
    await page.goto('/registration?flow=synthetic-registration-flow')
    await expect(page.getByRole('heading', { name: /registration unavailable/i })).toBeVisible()
    expect(requests.registrationFlowRequests).toBe(0)
  })

  test(`invite-only login reports disabled identity and retries initial verification at ${size} width`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height })
    const consoleCapture = attachConsoleCapture(page)
    const requests = trackOryRequests(page)
    await page.goto('/login')
    await page.getByLabel(/e[-\s]?mail/i).fill(SYNTHETIC.disabledEmail)
    await page.getByLabel(/password/i).fill(SYNTHETIC.loginPassword)
    await page.getByRole('button', { name: /^sign in$/i }).click()
    await expect(page.getByRole('alert')).toContainText(/account is disabled/i)
    await page.getByLabel(/e[-\s]?mail/i).fill('')
    await page.getByLabel(/password/i).fill('')
    await inspect(page, testInfo, `invite-disabled-identity-${size}`)
    expect(requests.registrationFlowRequests).toBe(0)
    expect(requests.loginIdentifier).toBe(true)

    await page.goto('/login?e2e-session-failure=1')
    await expect(page.getByRole('alert')).toContainText(/could not verify your ory session/i)
    await inspect(page, testInfo, `invite-session-verification-failure-${size}`)
    const writesBeforeRetry = requests.loginPassword
    await page.getByRole('button', { name: /^retry verification$/i }).click()
    await expect(page.getByLabel(/e[-\s]?mail/i)).toBeVisible()
    expect(requests.loginPassword).toBe(writesBeforeRetry)
    expect(requests.registrationFlowRequests).toBe(0)
    await consoleCapture.flush()
    expect(consoleCapture.hasSyntheticValue()).toBe(false)
    expect(consoleCapture.hasOryMswGroup()).toBe(false)
  })
}

// Acceptance: Kratos's error redirect shows a safe message and a way back, never its id or detail.
for (const { size, width, height } of VIEWPORTS) {
  test(`the Kratos error redirect is safe at ${size} width`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height })
    await page.goto('/error?id=synthetic-error-id')
    await expect(page.getByRole('heading', { name: /sign-in problem/i })).toBeVisible()
    await expect(page.getByRole('link', { name: /return to sign in/i })).toBeVisible()
    await expect(page.getByText('synthetic-error-id')).toHaveCount(0)
    await inspect(page, testInfo, `error-${size}`)
  })
}
