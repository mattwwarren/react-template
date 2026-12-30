import type { Membership, Organization } from '@/api/types'
import { getMockAuthSnapshot } from '@/auth/providers/mock'
import { hasSignedInSession } from '@/auth/sessionRevision'
import { mockMemberships, mockOrganizations, mockUsers } from '../factories'
import { oryMockState } from './oryState'

const STORAGE_KEY = 'mock-access-state'

type StoredAccessState = { disabledOrganizations?: unknown; disabledUsers?: unknown }
type LiveOrganization = Omit<Organization, 'enabled'> & { enabled: boolean }

let initialized = false
let organizations: LiveOrganization[] = []
let memberships: Membership[] = []
const disabledUsers = new Set<string>()

function cloneOrganization(organization: Organization): Organization {
  return {
    ...organization,
    ...(organization.users ? { users: organization.users.map((user) => ({ ...user })) } : {}),
  }
}

function persist(): void {
  try {
    const state: StoredAccessState = {
      disabledOrganizations: organizations.filter((org) => !org.enabled).map((org) => org.id),
      disabledUsers: [...disabledUsers],
    }
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // The mutable in-memory mock still serves this tab when session storage is unavailable.
  }
}

function ensureInitialized(): void {
  if (initialized) return
  initialized = true
  organizations = mockOrganizations.map(cloneOrganization)
  memberships = mockMemberships.map((membership) => ({ ...membership }))
  disabledUsers.clear()

  try {
    const stored = sessionStorage.getItem(STORAGE_KEY)
    if (!stored) return
    const parsed: unknown = JSON.parse(stored)
    if (typeof parsed !== 'object' || parsed === null) return
    const state = parsed as StoredAccessState
    if (Array.isArray(state.disabledOrganizations)) {
      for (const id of state.disabledOrganizations) {
        if (typeof id !== 'string') continue
        const organization = organizations.find((candidate) => candidate.id === id)
        if (organization) organization.enabled = false
      }
    }
    if (Array.isArray(state.disabledUsers)) {
      for (const id of state.disabledUsers) if (typeof id === 'string') disabledUsers.add(id)
    }
  } catch {
    // Ignore stale or unavailable mock-only persistence; reset remains deterministic.
  }
}

export function getLiveOrganizations(): LiveOrganization[] {
  ensureInitialized()
  return organizations
}

export function getLiveMemberships(): Membership[] {
  ensureInitialized()
  return memberships
}

/** Any signed-in provider is the one demo actor: provider subjects are never matched to members. */
export function getDemoActorId(): string | null {
  if (!getMockAuthSnapshot() && !oryMockState.currentUser && !hasSignedInSession()) return null
  return mockUsers[0]?.id ?? null
}

export function getCallerRole(
  organizationId: string,
  actorId = getDemoActorId()
): Membership['role'] | null {
  if (!actorId) return null
  return (
    getLiveMemberships().find(
      (membership) =>
        membership.organization_id === organizationId && membership.user_id === actorId
    )?.role ?? null
  )
}

export function isActorDisabled(actorId: string): boolean {
  ensureInitialized()
  return disabledUsers.has(actorId)
}

export function activeActorError(): string | null {
  const actorId = getDemoActorId()
  return !actorId || isActorDisabled(actorId) ? 'Authentication is required.' : null
}

export function getSelectedOrganizationId(request: Request): string | null {
  return request.headers.get('X-Selected-Org')
}

export function getSelectedOrganization(request: Request): Organization | undefined {
  const selectedId = getSelectedOrganizationId(request)
  return selectedId
    ? getLiveOrganizations().find((organization) => organization.id === selectedId)
    : undefined
}

export function selectedOrganizationIsDisabled(request: Request): boolean {
  return getSelectedOrganization(request)?.enabled === false
}

export function projectOrganization(
  organization: Organization,
  actorId = getDemoActorId(),
  expansion: 'members' | 'empty' | 'omit' = 'members'
): Organization {
  const role = getCallerRole(organization.id, actorId)
  const { users, ...metadata } = organization
  const includeUsers = expansion !== 'omit'
  return {
    ...metadata,
    caller_role: role,
    ...(includeUsers
      ? { users: organization.enabled && expansion === 'members' ? (users ?? []) : [] }
      : {}),
  }
}

export function discoverOrganizations(request: Request): Organization[] {
  const actorId = getDemoActorId()
  const selectedIsDisabled = selectedOrganizationIsDisabled(request)
  return getLiveOrganizations()
    .filter((organization) => {
      if (organization.enabled) return true
      return getCallerRole(organization.id, actorId) === 'owner'
    })
    .map((organization) => {
      const metadataOnly = selectedIsDisabled || !organization.enabled
      return projectOrganization(organization, actorId, metadataOnly ? 'omit' : 'members')
    })
}

export function disableOrganization(
  organizationId: string,
  enabled: boolean
): Organization | undefined {
  const organization = getLiveOrganizations().find((candidate) => candidate.id === organizationId)
  if (!organization) return undefined
  organization.enabled = enabled
  organization.updated_at = new Date().toISOString()
  persist()
  return organization
}

export function disableActor(actorId: string): void {
  ensureInitialized()
  disabledUsers.add(actorId)
  persist()
}

export function resetAccessState(): void {
  initialized = true
  organizations = mockOrganizations.map(cloneOrganization)
  memberships = mockMemberships.map((membership) => ({ ...membership }))
  disabledUsers.clear()
  try {
    sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    // Reset in-memory state even where storage is unavailable.
  }
}

export function deleteLiveOrganization(organizationId: string): boolean {
  const index = getLiveOrganizations().findIndex(
    (organization) => organization.id === organizationId
  )
  if (index < 0) return false
  organizations.splice(index, 1)
  memberships = memberships.filter((membership) => membership.organization_id !== organizationId)
  persist()
  return true
}

export function addLiveOrganization(organization: Organization, actorId: string | null): void {
  getLiveOrganizations().push(organization)
  if (actorId) {
    getLiveMemberships().push({
      id: crypto.randomUUID(),
      user_id: actorId,
      organization_id: organization.id,
      role: 'owner',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
  }
}

export function updateLiveOrganization(
  organizationId: string,
  name: string | undefined
): Organization | undefined {
  const organization = getLiveOrganizations().find((candidate) => candidate.id === organizationId)
  if (!organization) return undefined
  if (name) organization.name = name
  organization.updated_at = new Date().toISOString()
  return organization
}
