import { expect, type Page } from '@playwright/test'

// Wait for finite animations to settle, then verify one animation-free frame.
// Infinite animations are excluded so this cannot hang on spinners.
export async function waitForFiniteAnimations(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const runningFiniteAnimations = () =>
      document
        .getAnimations()
        .filter(
          (animation) =>
            animation.effect?.getTiming().iterations !== Infinity &&
            (animation.playState === 'running' || animation.playState === 'pending')
        )

    while (true) {
      const animations = runningFiniteAnimations()
      if (animations.length > 0) {
        await Promise.all(animations.map((animation) => animation.finished.catch(() => undefined)))
        continue
      }

      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      if (runningFiniteAnimations().length === 0) return
    }
  })
}

// Sets dark theme on <html>. A page.goto reload drops the class; SPA clicks do not.
export async function enableDarkTheme(page: Page): Promise<void> {
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  await expect(page.locator('html')).toHaveClass(/dark/)
  await waitForFiniteAnimations(page)
}

// Assert the theme for every capture and scan, including light-mode cases.
export async function expectScheme(page: Page, dark: boolean): Promise<void> {
  await expect(page.locator('html')).toHaveClass(dark ? /\bdark\b/ : /^(?!.*\bdark\b)/)
}
