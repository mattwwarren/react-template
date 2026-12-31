import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { assertAccessible } from './support/axe.mjs'
import { contrastRatio } from './support/contrast'

// project-identity.json is rendered by Copier from the project_name answer.
const { projectName } = JSON.parse(
  readFileSync(new URL('./project-identity.json', import.meta.url), 'utf8')
) as { projectName: string }
const longHeading = 'A Long Project Name For Minimal Profile Reflow Checks'

test('minimal home stays readable across viewports and color schemes', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/')
  await expect(page).toHaveTitle(projectName)
  const main = page.getByRole('main')
  await expect(main).toHaveCount(1)
  const heading = main.getByRole('heading', { level: 1 })
  await expect(heading).toHaveText(projectName)
  await expect(page.getByRole('navigation')).toHaveCount(0)
  await expect(page.getByRole('link')).toHaveCount(0)
  await expect(page.getByRole('button')).toHaveCount(0)

  const foreground = await main.evaluate((element) => getComputedStyle(element).color)
  const background = await main.evaluate((element) => getComputedStyle(element).backgroundColor)
  expect(contrastRatio(foreground, background)).toBeGreaterThanOrEqual(4.5)
  await assertAccessible(page, 'minimal-home')
  await page.screenshot({ path: 'test-results/minimal-home/desktop-light.png', fullPage: true })

  await page.emulateMedia({ colorScheme: 'dark' })
  await page.locator('html').evaluate((element) => element.classList.add('dark'))
  const darkForeground = await main.evaluate((element) => getComputedStyle(element).color)
  const darkBackground = await main.evaluate((element) => getComputedStyle(element).backgroundColor)
  expect(darkBackground).not.toBe(background)
  expect(contrastRatio(darkForeground, darkBackground)).toBeGreaterThanOrEqual(4.5)
  await assertAccessible(page, 'minimal-home-dark')
  await page.screenshot({ path: 'test-results/minimal-home/desktop-dark.png', fullPage: true })

  await page.emulateMedia({ colorScheme: 'light' })
  await page.setViewportSize({ width: 375, height: 812 })
  await page.reload()
  await expect(heading).toHaveText(projectName)
  // A short project name would not exercise wrapping, so the reflow check sets a long one.
  await heading.evaluate((element, text) => {
    element.textContent = text
  }, longHeading)
  const dimensions = await page.evaluate(() => ({
    documentWidth: document.documentElement.scrollWidth,
    viewportWidth: window.innerWidth,
    headingLeft: document.querySelector('h1')?.getBoundingClientRect().left ?? 0,
    headingRight: document.querySelector('h1')?.getBoundingClientRect().right ?? 0,
  }))
  expect(dimensions.documentWidth).toBeLessThanOrEqual(dimensions.viewportWidth)
  expect(dimensions.headingLeft).toBeGreaterThanOrEqual(0)
  expect(dimensions.headingRight).toBeLessThanOrEqual(dimensions.viewportWidth)
  await page.screenshot({ path: 'test-results/minimal-home/phone-light.png', fullPage: true })

  await page.emulateMedia({ colorScheme: 'dark' })
  await page.reload()
  await page.locator('html').evaluate((element) => element.classList.add('dark'))
  const darkColors = await page.getByRole('main').evaluate((element) => ({
    foreground: getComputedStyle(element).color,
    background: getComputedStyle(element).backgroundColor,
  }))
  expect(contrastRatio(darkColors.foreground, darkColors.background)).toBeGreaterThanOrEqual(4.5)
  await assertAccessible(page, 'minimal-home-dark')
  await page.screenshot({ path: 'test-results/minimal-home/phone-dark.png', fullPage: true })
})
