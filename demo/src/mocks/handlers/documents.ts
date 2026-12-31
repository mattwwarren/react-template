import { HttpResponse, http } from 'msw'
import { createDocument, mockDocuments } from '../factories'
import {
  getDemoActorId,
  getLiveOrganizations,
  isActorDisabled,
  selectedOrganizationIsDisabled,
} from './accessState'
import { apiUrl, extractPaginationFromUrl, paginateArray } from './utils'

// Mutable copy for CRUD operations
let documents = [...mockDocuments]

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

export const documentHandlers = [
  // List the same mutable collection used by upload and delete.
  http.get(apiUrl('/documents'), ({ request }) => {
    const rejected = refusal(request)
    if (rejected) return rejected
    const url = new URL(request.url)
    const { page, size } = extractPaginationFromUrl(url)

    return HttpResponse.json(paginateArray(documents, page, size))
  }),

  // Upload (multipart/form-data)
  http.post(apiUrl('/documents'), async ({ request }) => {
    const rejected = refusal(request)
    if (rejected) return rejected
    const formData = await request.formData()
    const file = formData.get('file') as File | null
    const organizationId = formData.get('organization_id')

    if (!file || typeof organizationId !== 'string') {
      return HttpResponse.json(
        { detail: [{ loc: ['body', 'file'], msg: 'Field required', type: 'missing' }] },
        { status: 422 }
      )
    }

    const organization = getLiveOrganizations().find((candidate) => candidate.id === organizationId)
    if (organization && !organization.enabled) {
      return HttpResponse.json({ detail: 'Organization is disabled.' }, { status: 403 })
    }

    const doc = createDocument({
      filename: file.name,
      content_type: file.type || 'application/octet-stream',
      file_size: file.size,
      organization_id: organizationId,
    })
    documents.push(doc)
    return HttpResponse.json(doc, { status: 201 })
  }),

  // Get metadata
  http.get(apiUrl('/documents/:id'), ({ params, request }) => {
    const rejected = refusal(request)
    if (rejected) return rejected
    const doc = documents.find((d) => d.id === params.id)
    if (!doc) {
      return new HttpResponse(null, { status: 404 })
    }
    return HttpResponse.json(doc)
  }),

  // Download (returns mock file content)
  http.get(apiUrl('/documents/:id/download'), ({ params, request }) => {
    const rejected = refusal(request)
    if (rejected) return rejected
    const doc = documents.find((d) => d.id === params.id)
    if (!doc) {
      return new HttpResponse(null, { status: 404 })
    }

    // Return a simple text response as mock file content
    const mockContent = `Mock file content for ${doc.filename}`
    return new HttpResponse(mockContent, {
      headers: {
        'Content-Type': doc.content_type,
        'Content-Disposition': `attachment; filename="${doc.filename}"`,
      },
    })
  }),

  // Delete
  http.delete(apiUrl('/documents/:id'), ({ params, request }) => {
    const rejected = refusal(request)
    if (rejected) return rejected
    const idx = documents.findIndex((d) => d.id === params.id)
    if (idx === -1) {
      return new HttpResponse(null, { status: 404 })
    }
    documents.splice(idx, 1)
    return new HttpResponse(null, { status: 204 })
  }),
]

// Reset function for testing
export function resetDocuments() {
  documents = [...mockDocuments]
}
