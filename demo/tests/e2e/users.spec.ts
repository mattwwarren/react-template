import { DIALOG_TIMEOUT } from './utils/constants'
import { expect, test } from './utils/fixtures'

test.describe('Users', () => {
  test('displays users list', async ({ page }) => {
    await page.goto('/users')

    // Page title should be visible
    await expect(page.getByRole('heading', { name: /users/i })).toBeVisible()

    // Table should be visible with data
    await expect(page.getByRole('table')).toBeVisible()

    // Wait for data to load - should have multiple rows
    await page.waitForSelector('table tbody tr')
    const rowCount = await page.locator('table tbody tr').count()
    expect(rowCount).toBeGreaterThan(0)
  })

  test('shows pagination controls', async ({ page }) => {
    await page.goto('/users')

    // Wait for data to load
    await expect(page.getByRole('table')).toBeVisible()

    // Pagination should be visible (25 mock users, 10 per page = 3 pages)
    await expect(page.getByText(/page 1 of/i)).toBeVisible()
  })

  test('can navigate to next page', async ({ page }) => {
    // Acceptance: the browser always requests same-origin /api/users, while
    // Vite strips /api before forwarding and MSW can intercept that same URL.
    const matchesUsersUrl = (urlText: string, pageNumber: number) => {
      const url = new URL(urlText)
      return (
        (url.pathname === '/users' || url.pathname === '/api/users') &&
        url.searchParams.get('page') === String(pageNumber) &&
        url.searchParams.get('size') === '10'
      )
    }
    const armUsersPage = (pageNumber: number) =>
      page
        .waitForResponse(
          (response) =>
            response.request().method() === 'GET' &&
            response.request().resourceType() === 'fetch' &&
            matchesUsersUrl(response.url(), pageNumber)
        )
        .catch((error: Error) => error)
    const expectRoute = (urlText: string, pageNumber: number) => {
      const url = new URL(urlText)
      expect(url.origin).toBe(new URL(page.url()).origin)
      expect(url.pathname).toBe('/api/users')
      expect(url.searchParams.get('page')).toBe(String(pageNumber))
      expect(url.searchParams.get('size')).toBe('10')
    }
    const expectSuccessfulResponse = async (
      responsePromise: ReturnType<typeof armUsersPage>,
      pageNumber: number
    ) => {
      const response = await responsePromise
      expect(response).not.toBeInstanceOf(Error)
      if (response instanceof Error) throw response
      expect(response.ok()).toBeTruthy()
      expectRoute(response.url(), pageNumber)
    }

    const firstPage = armUsersPage(1)
    await page.goto('/users')
    await expectSuccessfulResponse(firstPage, 1)

    // Wait for initial load
    await expect(page.getByText(/page 1 of/i)).toBeVisible()
    await expect(page.locator('table tbody tr')).toHaveCount(10)
    const nextButton = page.getByRole('button', { name: /next/i })
    await nextButton.scrollIntoViewIfNeeded()
    await nextButton.focus()
    await expect(nextButton).toBeFocused()
    await page.screenshot({ path: 'test-results/users/pagination-page-1.png', fullPage: true })

    // Advance from the focused Next button with the keyboard.
    const secondPage = armUsersPage(2)
    await nextButton.press('Enter')
    await expectSuccessfulResponse(secondPage, 2)

    // Should show page 2
    await expect(page.getByText(/page 2 of/i)).toBeVisible()
    await expect(page.locator('table tbody tr')).toHaveCount(10)
    await nextButton.scrollIntoViewIfNeeded()
    await page.screenshot({ path: 'test-results/users/pagination-page-2.png', fullPage: true })

    // URL should update with page parameter
    await expect(page).toHaveURL(/page=2/)
  })

  test('opens create user dialog', async ({ page }) => {
    await page.goto('/users')

    // Click create button
    await page.getByRole('button', { name: /create user/i }).click()

    // Dialog should open
    await expect(page.getByRole('dialog')).toBeVisible()

    // Form fields should be present
    await expect(page.getByLabel(/name/i)).toBeVisible()
    await expect(page.getByLabel(/email/i)).toBeVisible()
  })

  test('creates a new user and dialog closes', async ({ page }) => {
    await page.goto('/users')

    // Open create dialog
    await page.getByRole('button', { name: /create user/i }).click()
    await expect(page.getByRole('dialog')).toBeVisible()

    // Fill form
    await page.getByLabel(/name/i).fill('E2E Test User')
    await page.getByLabel(/email/i).fill('e2e-test@example.com')

    // Submit - clicking the submit button inside dialog
    await page.locator('[role="dialog"] button[type="submit"]').click()

    // Dialog should close after successful submission
    await expect(page.getByRole('dialog')).not.toBeVisible({ timeout: DIALOG_TIMEOUT })
  })

  test('validates form on create', async ({ page }) => {
    await page.goto('/users')

    // Open create dialog
    await page.getByRole('button', { name: /create user/i }).click()

    // Try to submit empty form
    await page.locator('[role="dialog"] button[type="submit"]').click()

    // Validation error should appear
    await expect(page.getByText(/name is required/i)).toBeVisible()
  })

  test('can view user detail by clicking name', async ({ page }) => {
    await page.goto('/users')

    // Wait for data to load
    await expect(page.getByRole('table')).toBeVisible()
    await page.waitForSelector('table tbody tr')

    // Click on first user name link (the name column contains a link)
    const firstUserLink = page.locator('table tbody tr').first().locator('a').first()
    await firstUserLink.click()

    // Should navigate to detail page
    await expect(page).toHaveURL(/\/users\//)

    // User details should be visible
    await expect(page.getByRole('heading')).toBeVisible()
  })

  test('shows actions dropdown menu', async ({ page }) => {
    await page.goto('/users')

    // Wait for data to load
    await expect(page.getByRole('table')).toBeVisible()
    await page.waitForSelector('table tbody tr')

    // Click the actions button (three dots menu)
    const actionsButton = page.locator('table tbody tr').first().getByRole('button')
    await actionsButton.click()

    // Dropdown should be visible with options
    await expect(page.getByRole('menuitem', { name: /view details/i })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: /edit/i })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: /delete/i })).toBeVisible()
  })

  test('should edit user via actions dropdown', async ({ page }) => {
    await page.goto('/users')

    // Wait for data to load
    await expect(page.getByRole('table')).toBeVisible()
    await page.waitForSelector('table tbody tr')

    // Get the first row
    const firstRow = page.locator('table tbody tr').first()

    // Click the actions button (three dots menu) on first row
    const actionsButton = firstRow.getByRole('button')
    await actionsButton.click()

    // Click edit action
    await page.getByRole('menuitem', { name: /edit/i }).click()

    // Edit dialog should open
    await expect(page.getByRole('dialog')).toBeVisible()
    await expect(page.getByText(/edit user/i)).toBeVisible()

    // Clear and fill new name
    const nameInput = page.getByLabel(/name/i)
    await nameInput.clear()
    await nameInput.fill('Updated User Name')

    // Submit the form
    await page.locator('[role="dialog"] button[type="submit"]').click()

    // Dialog should close after successful submission
    await expect(page.getByRole('dialog')).not.toBeVisible({ timeout: DIALOG_TIMEOUT })

    // Verify the name was updated in the table (MSW handlers update in-memory)
    await expect(firstRow.locator('a').first()).toHaveText('Updated User Name')
  })

  test('should delete user via actions dropdown', async ({ page }) => {
    await page.goto('/users')

    // Wait for data to load
    await expect(page.getByRole('table')).toBeVisible()
    await page.waitForSelector('table tbody tr')

    // Get the first user's name before deleting
    const firstRow = page.locator('table tbody tr').first()
    const userToDelete = await firstRow.locator('a').first().textContent()

    // Click the actions button (three dots menu) on first row
    const actionsButton = firstRow.getByRole('button')
    await actionsButton.click()

    // Click delete action
    await page.getByRole('menuitem', { name: /delete/i }).click()

    // Delete confirmation dialog should open (AlertDialog)
    await expect(page.getByRole('alertdialog')).toBeVisible()
    await expect(page.getByText(/are you sure/i)).toBeVisible()

    // Confirm deletion
    await page.getByRole('button', { name: /delete/i }).click()

    // Dialog should close
    await expect(page.getByRole('alertdialog')).not.toBeVisible({ timeout: DIALOG_TIMEOUT })

    // The deleted user's name should no longer appear (retrying assertion, not a one-shot count)
    await expect(page.getByRole('link', { name: userToDelete as string })).toHaveCount(0)

    // Total drops by one: the mock dataset has 25 users, so 24 remain after the delete
    await expect(page.getByText(/of 24 results/i)).toBeVisible()
  })

  test('can cancel delete operation', async ({ page }) => {
    // Pair the navigation with the users list request, so the table wait starts from the data load
    const usersLoaded = page.waitForResponse(
      (response) => response.request().method() === 'GET' && /\/users(\?|$)/.test(response.url())
    )
    await Promise.all([usersLoaded, page.goto('/users')])

    // Wait for data to load
    await expect(page.getByRole('table')).toBeVisible()
    await page.waitForSelector('table tbody tr')

    // Count initial rows
    const initialRowCount = await page.locator('table tbody tr').count()

    // Click the actions button on first row
    const actionsButton = page.locator('table tbody tr').first().getByRole('button')
    await actionsButton.click()

    // Click delete action
    await page.getByRole('menuitem', { name: /delete/i }).click()

    // Delete confirmation dialog should open
    await expect(page.getByRole('alertdialog')).toBeVisible()

    // Click cancel
    await page.getByRole('button', { name: /cancel/i }).click()

    // Dialog should close
    await expect(page.getByRole('alertdialog')).not.toBeVisible()

    // Row count should remain the same
    const newRowCount = await page.locator('table tbody tr').count()
    expect(newRowCount).toBe(initialRowCount)
  })
})
