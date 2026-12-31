/**
 * Organization selection state management.
 * Stores selected organization ID in localStorage.
 */

export const SELECTED_ORGANIZATION_KEY = 'selectedOrganizationId'

/**
 * Branded type for UUID strings to prevent accidental mixing with regular strings.
 * Provides compile-time safety for UUID values.
 */
type UUID = string & { readonly __brand: 'UUID' }

/**
 * Validate organization ID format (UUID v4).
 * Ensures the organization ID matches the expected UUID v4 pattern.
 * Returns a branded UUID type for stronger type safety.
 */
export function isValidOrgId(value: unknown): value is UUID {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  )
}

/**
 * Retrieve the selected organization ID from localStorage.
 * Returns null if not set or if localStorage is unavailable.
 */
export function getSelectedOrganization(): string | null {
  try {
    return localStorage.getItem(SELECTED_ORGANIZATION_KEY)
  } catch {
    return null
  }
}

/**
 * Subscribe to organization selection changes from this window or another tab.
 */
export function subscribeSelectedOrganization(listener: () => void): () => void {
  const handleStorage = (event: StorageEvent) => {
    if (event.key === SELECTED_ORGANIZATION_KEY || event.key === null) listener()
  }

  window.addEventListener('storage', handleStorage)
  return () => window.removeEventListener('storage', handleStorage)
}

/**
 * Store the selected organization ID in localStorage.
 * Dispatches a storage event for cross-tab synchronization.
 */
export function setSelectedOrganization(orgId: string): void {
  localStorage.setItem(SELECTED_ORGANIZATION_KEY, orgId)

  // Dispatch storage event for cross-tab sync
  window.dispatchEvent(
    new StorageEvent('storage', {
      key: SELECTED_ORGANIZATION_KEY,
      newValue: orgId,
    })
  )
}

/**
 * Clear the selected organization ID from localStorage.
 * Dispatches a storage event for cross-tab synchronization.
 */
export function clearSelectedOrganization(): void {
  localStorage.removeItem(SELECTED_ORGANIZATION_KEY)

  window.dispatchEvent(
    new StorageEvent('storage', {
      key: SELECTED_ORGANIZATION_KEY,
      newValue: null,
    })
  )
}
