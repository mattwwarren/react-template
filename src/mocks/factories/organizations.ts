import type { Organization, OrganizationInfo } from '@/api/types'
import { faker } from './index'

export function createOrganization(overrides?: Partial<Organization>): Organization {
  const createdAt = faker.date.past().toISOString()
  const organization = {
    id: faker.string.uuid(),
    name: faker.company.name(),
    created_at: createdAt,
    updated_at: createdAt,
    users: [],
    enabled: true,
    caller_role: null,
    ...overrides,
  }
  return organization
}

export function createOrganizationInfo(overrides?: Partial<OrganizationInfo>): OrganizationInfo {
  const createdAt = faker.date.past().toISOString()
  return {
    id: faker.string.uuid(),
    name: faker.company.name(),
    created_at: createdAt,
    updated_at: createdAt,
    ...overrides,
  }
}

export function createOrganizations(count: number): Organization[] {
  return Array.from({ length: count }, () => createOrganization())
}
