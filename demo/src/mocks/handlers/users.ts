import { HttpResponse, http } from 'msw'
import { z } from 'zod'
import type { Organization, User } from '@/api/types'
import { createUser, mockUsers } from '../factories'
import {
  disableActor,
  getDemoActorId,
  getLiveMemberships,
  getLiveOrganizations,
  isActorDisabled,
  selectedOrganizationIsDisabled,
} from './accessState'
import { apiUrl, extractPaginationFromUrl, paginateArray } from './utils'

const UserCreateSchema = z
  .object({
    email: z.string().email('Invalid email address'),
    name: z.string().min(1, 'Name is required').max(100, 'Name too long'),
  })
  .strict()

const UserUpdateSchema = z
  .object({
    email: z.string().email('Invalid email address').optional(),
    name: z.string().min(1, 'Name is required').max(100, 'Name too long').optional(),
  })
  .strict()

let users = [...mockUsers]

function refusal(request: Request): Response | null {
  const actorId = getDemoActorId()
  if (actorId && isActorDisabled(actorId)) {
    return HttpResponse.json({ detail: 'User is disabled.' }, { status: 401 })
  }
  if (selectedOrganizationIsDisabled(request)) {
    return HttpResponse.json({ detail: 'Organization is disabled.' }, { status: 403 })
  }
  return null
}

function projectUser(user: User): User {
  const activeOrganizations = getLiveMemberships()
    .filter((membership) => membership.user_id === user.id)
    .map((membership) =>
      getLiveOrganizations().find((organization) => organization.id === membership.organization_id)
    )
    .filter((organization): organization is Organization => organization?.enabled === true)
    .map((organization) => ({
      id: organization.id,
      name: organization.name,
      created_at: organization.created_at,
      updated_at: organization.updated_at,
    }))
  return { ...user, organizations: activeOrganizations }
}

export const userHandlers = [
  http.get(apiUrl('/users'), ({ request }) => {
    const rejected = refusal(request)
    if (rejected) return rejected
    const url = new URL(request.url)
    const { page, size } = extractPaginationFromUrl(url)
    return HttpResponse.json(paginateArray(users.map(projectUser), page, size))
  }),

  http.get(apiUrl('/users/:id'), ({ params, request }) => {
    const rejected = refusal(request)
    if (rejected) return rejected
    const user = users.find((candidate) => candidate.id === params.id)
    return user ? HttpResponse.json(projectUser(user)) : new HttpResponse(null, { status: 404 })
  }),

  http.post(apiUrl('/users'), async ({ request }) => {
    const rejected = refusal(request)
    if (rejected) return rejected
    const result = UserCreateSchema.safeParse(await request.json())
    if (!result.success) {
      return HttpResponse.json(
        {
          detail: result.error.issues.map((issue) => ({
            loc: [issue.path[0]],
            msg: issue.message,
          })),
        },
        { status: 422 }
      )
    }
    const user = createUser({ ...result.data })
    users.push(user)
    return HttpResponse.json(projectUser(user), { status: 201 })
  }),

  http.patch(apiUrl('/users/:id'), async ({ params, request }) => {
    const rejected = refusal(request)
    if (rejected) return rejected
    const index = users.findIndex((candidate) => candidate.id === params.id)
    if (index < 0) return new HttpResponse(null, { status: 404 })
    const result = UserUpdateSchema.safeParse(await request.json())
    if (!result.success) {
      return HttpResponse.json(
        {
          detail: result.error.issues.map((issue) => ({
            loc: [issue.path[0]],
            msg: issue.message,
          })),
        },
        { status: 422 }
      )
    }
    const current = users[index]
    if (!current) return new HttpResponse(null, { status: 404 })
    users[index] = {
      ...current,
      email: result.data.email ?? current.email,
      name: result.data.name ?? current.name,
      updated_at: new Date().toISOString(),
    }
    const updated = users[index]
    return updated
      ? HttpResponse.json(projectUser(updated))
      : new HttpResponse(null, { status: 500 })
  }),

  http.delete(apiUrl('/users/:id'), ({ params, request }) => {
    const rejected = refusal(request)
    if (rejected) return rejected
    const index = users.findIndex((candidate) => candidate.id === params.id)
    if (index < 0) return new HttpResponse(null, { status: 404 })
    users.splice(index, 1)
    return new HttpResponse(null, { status: 204 })
  }),

  http.post(apiUrl('/users/me/disable'), () => {
    const actorId = getDemoActorId()
    if (!actorId || isActorDisabled(actorId)) {
      return HttpResponse.json({ detail: 'Authentication is required.' }, { status: 401 })
    }
    const enabledOwnedOrganizations = getLiveOrganizations().filter(
      (organization) =>
        organization.enabled &&
        getLiveMemberships().some(
          (membership) =>
            membership.organization_id === organization.id &&
            membership.user_id === actorId &&
            membership.role === 'owner'
        )
    )
    const hasSoleOwnerOrganization = enabledOwnedOrganizations.some((organization) => {
      const enabledOwnerCount = getLiveMemberships().filter(
        (membership) =>
          membership.organization_id === organization.id &&
          membership.role === 'owner' &&
          !isActorDisabled(membership.user_id)
      ).length
      return enabledOwnerCount <= 1
    })
    if (hasSoleOwnerOrganization) {
      return HttpResponse.json(
        {
          detail:
            'Cannot disable account while you are the only enabled owner of an enabled organization. Assign another enabled owner or disable that organization first.',
        },
        { status: 409 }
      )
    }
    disableActor(actorId)
    return new HttpResponse(null, { status: 204 })
  }),
]

export function resetUsers(): void {
  users = [...mockUsers]
}
