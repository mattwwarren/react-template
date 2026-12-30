import { HttpResponse, http } from 'msw'
import { z } from 'zod'
import { createOrganization } from '../factories'
import {
  addLiveOrganization,
  deleteLiveOrganization,
  disableOrganization,
  discoverOrganizations,
  getCallerRole,
  getDemoActorId,
  getLiveOrganizations,
  getSelectedOrganizationId,
  isActorDisabled,
  projectOrganization,
  resetAccessState,
  selectedOrganizationIsDisabled,
  updateLiveOrganization,
} from './accessState'
import { apiUrl, extractPaginationFromUrl, paginateArray } from './utils'

const OrganizationCreateSchema = z
  .object({ name: z.string().min(1, 'Name is required').max(100, 'Name too long') })
  .strict()

const OrganizationUpdateSchema = z
  .object({ name: z.string().min(1, 'Name is required').max(100, 'Name too long').optional() })
  .strict()

function rejectedDisabledActor(): Response | null {
  const actorId = getDemoActorId()
  return actorId && isActorDisabled(actorId)
    ? HttpResponse.json({ detail: 'User is disabled.' }, { status: 401 })
    : null
}

function toggleHandler(enabled: boolean) {
  const action = enabled ? 'enable' : 'disable'
  return http.post(apiUrl(`/organizations/:id/${action}`), ({ params, request }) => {
    const disabledActor = rejectedDisabledActor()
    if (disabledActor) return disabledActor
    const actorId = getDemoActorId()
    if (!actorId)
      return HttpResponse.json({ detail: 'Authentication is required.' }, { status: 401 })

    const selectedId = getSelectedOrganizationId(request)
    if (!selectedId) {
      return HttpResponse.json(
        { detail: 'Select an organization before changing its access.' },
        { status: 400 }
      )
    }
    const role = getCallerRole(selectedId, actorId)
    if (selectedId !== params.id) {
      return role === 'owner'
        ? new HttpResponse(null, { status: 404 })
        : HttpResponse.json(
            { detail: 'Only an enabled organization owner can change organization access.' },
            { status: 403 }
          )
    }
    if (role !== 'owner') {
      return HttpResponse.json(
        { detail: 'Only an enabled organization owner can change organization access.' },
        { status: 403 }
      )
    }
    const organization = disableOrganization(String(params.id), enabled)
    if (!organization) return new HttpResponse(null, { status: 404 })
    return new HttpResponse(null, { status: 204 })
  })
}

export const organizationHandlers = [
  http.get(apiUrl('/organizations'), ({ request }) => {
    const rejected = rejectedDisabledActor()
    if (rejected) return rejected
    const url = new URL(request.url)
    const { page, size } = extractPaginationFromUrl(url)
    return HttpResponse.json(paginateArray(discoverOrganizations(request), page, size))
  }),

  http.get(apiUrl('/organizations/:id'), ({ params, request }) => {
    const rejected = rejectedDisabledActor()
    if (rejected) return rejected
    const organization = getLiveOrganizations().find((candidate) => candidate.id === params.id)
    if (!organization) return new HttpResponse(null, { status: 404 })
    const actorId = getDemoActorId()
    if (!organization.enabled && getCallerRole(organization.id, actorId) !== 'owner') {
      return new HttpResponse(null, { status: 404 })
    }
    const expansion =
      !organization.enabled || selectedOrganizationIsDisabled(request) ? 'empty' : 'members'
    return HttpResponse.json(projectOrganization(organization, actorId, expansion))
  }),

  http.post(apiUrl('/organizations'), async ({ request }) => {
    const rejected = rejectedDisabledActor()
    if (rejected) return rejected
    const body: unknown = await request.json()
    const result = OrganizationCreateSchema.safeParse(body)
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
    const organization = createOrganization({ ...result.data })
    addLiveOrganization(organization, getDemoActorId())
    return HttpResponse.json(projectOrganization(organization), { status: 201 })
  }),

  http.patch(apiUrl('/organizations/:id'), async ({ params, request }) => {
    const rejected = rejectedDisabledActor()
    if (rejected) return rejected
    if (selectedOrganizationIsDisabled(request)) {
      return HttpResponse.json({ detail: 'Organization is disabled.' }, { status: 403 })
    }
    const body: unknown = await request.json()
    const result = OrganizationUpdateSchema.safeParse(body)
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
    const organization = updateLiveOrganization(String(params.id), result.data.name)
    if (!organization) return new HttpResponse(null, { status: 404 })
    return HttpResponse.json(projectOrganization(organization))
  }),

  http.delete(apiUrl('/organizations/:id'), ({ params, request }) => {
    const rejected = rejectedDisabledActor()
    if (rejected) return rejected
    if (selectedOrganizationIsDisabled(request)) {
      return HttpResponse.json({ detail: 'Organization is disabled.' }, { status: 403 })
    }
    return deleteLiveOrganization(String(params.id))
      ? new HttpResponse(null, { status: 204 })
      : new HttpResponse(null, { status: 404 })
  }),

  toggleHandler(false),
  toggleHandler(true),
]

export function resetOrganizations(): void {
  resetAccessState()
}
