import { authHandlers, resetAuth } from './auth'
import { documentHandlers, resetDocuments } from './documents'
import { membershipHandlers, resetMemberships } from './memberships'
import { organizationHandlers, resetOrganizations } from './organizations'
import { oryHandlers, resetOryMocks } from './ory'
import { resetUsers, userHandlers } from './users'

export const handlers = [
  ...authHandlers,
  ...userHandlers,
  ...organizationHandlers,
  ...membershipHandlers,
  ...documentHandlers,
  ...oryHandlers,
]

// Reset all handlers to initial state (for test isolation)
export function resetAllHandlers(): void {
  resetAuth()
  resetUsers()
  resetOrganizations()
  resetMemberships()
  resetDocuments()
  resetOryMocks()
}

// Re-export individual reset functions for granular control
export {
  resetAuth,
  resetDocuments,
  resetMemberships,
  resetOrganizations,
  resetOryMocks,
  resetUsers,
}
