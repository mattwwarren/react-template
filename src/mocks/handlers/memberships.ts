import { HttpResponse, http } from 'msw'
import type { MembershipCreate, MembershipUpdate } from '@/api/types'
import { createMembership } from '../factories'
import {
  getDemoActorId,
  getLiveMemberships,
  isActorDisabled,
  resetAccessState,
  selectedOrganizationIsDisabled,
} from './accessState'
import { apiUrl, paginateArray } from './utils'

function denied(request: Request): Response | null {
  const actorId = getDemoActorId()
  if (actorId && isActorDisabled(actorId)) {
    return HttpResponse.json({ detail: 'User is disabled.' }, { status: 401 })
  }
  if (selectedOrganizationIsDisabled(request)) {
    return HttpResponse.json({ detail: 'Organization is disabled.' }, { status: 403 })
  }
  return null
}

export const membershipHandlers = [
  http.get(apiUrl('/memberships'), ({ request }) => {
    const refusal = denied(request)
    if (refusal) return refusal
    const url = new URL(request.url)
    const page = Number.parseInt(url.searchParams.get('page') || '1', 10)
    const size = Number.parseInt(url.searchParams.get('size') || '10', 10)
    const memberships = getLiveMemberships()
    const selectedId = request.headers.get('X-Selected-Org')
    const visible = selectedId
      ? memberships.filter((membership) => membership.organization_id === selectedId)
      : memberships
    return HttpResponse.json(paginateArray(visible, page, size))
  }),

  http.post(apiUrl('/memberships'), async ({ request }) => {
    const refusal = denied(request)
    if (refusal) return refusal
    const body = (await request.json()) as MembershipCreate
    const membership = createMembership({ ...body })
    getLiveMemberships().push(membership)
    return HttpResponse.json(membership, { status: 201 })
  }),

  http.patch(apiUrl('/memberships/:id'), async ({ params, request }) => {
    const refusal = denied(request)
    if (refusal) return refusal
    const memberships = getLiveMemberships()
    const index = memberships.findIndex((membership) => membership.id === params.id)
    if (index < 0) return new HttpResponse(null, { status: 404 })
    const current = memberships[index]
    if (!current) return new HttpResponse(null, { status: 404 })
    const body = (await request.json()) as MembershipUpdate
    if (body.role) {
      memberships[index] = {
        ...current,
        role: body.role,
        updated_at: new Date().toISOString(),
      }
    }
    const updated = memberships[index]
    return updated ? HttpResponse.json(updated) : new HttpResponse(null, { status: 500 })
  }),

  http.delete(apiUrl('/memberships/:id'), ({ params, request }) => {
    const refusal = denied(request)
    if (refusal) return refusal
    const memberships = getLiveMemberships()
    const index = memberships.findIndex((membership) => membership.id === params.id)
    if (index < 0) return new HttpResponse(null, { status: 404 })
    memberships.splice(index, 1)
    return new HttpResponse(null, { status: 204 })
  }),
]

export function resetMemberships(): void {
  resetAccessState()
}
