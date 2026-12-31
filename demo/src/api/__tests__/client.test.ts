import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockDocuments } from '@/mocks/factories'
import { ApiError, fetchApi, fetchApiFormData } from '../client'
import { documentsApi } from '../documents'

describe('API client', () => {
  let originalFetch: typeof global.fetch

  beforeEach(() => {
    // Preserve the active MSW fetch interceptor while restoring per-test mocks.
    originalFetch = global.fetch
    // Reset fetch mock before each test
    vi.clearAllMocks()
  })

  afterEach(() => {
    // Restore original fetch
    global.fetch = originalFetch
  })

  describe('fetchApi', () => {
    it('returns JSON response for successful request', async () => {
      const mockData = { id: '1', name: 'Test User' }

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => mockData,
      })

      const result = await fetchApi<typeof mockData>('/users/1')

      expect(result).toEqual(mockData)
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/users/1'),
        expect.objectContaining({
          headers: expect.objectContaining({
            'Content-Type': 'application/json',
          }),
        })
      )
    })

    it('returns undefined for 204 No Content', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 204,
      })

      const result = await fetchApi<void>('/users/1', { method: 'DELETE' })

      expect(result).toBeUndefined()
    })

    it('throws ApiError with detail message from response', async () => {
      const errorDetail = 'User not found'

      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        json: async () => ({ detail: errorDetail }),
      })

      await expect(fetchApi('/users/invalid-id')).rejects.toThrow(ApiError)

      try {
        await fetchApi('/users/invalid-id')
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError)
        if (error instanceof ApiError) {
          expect(error.status).toBe(404)
          expect(error.statusText).toBe('Not Found')
          expect(error.message).toBe(errorDetail)
        }
      }
    })

    it('throws ApiError with message field if detail not present', async () => {
      const errorMessage = 'Something went wrong'

      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        json: async () => ({ message: errorMessage }),
      })

      try {
        await fetchApi('/users')
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError)
        if (error instanceof ApiError) {
          expect(error.message).toBe(errorMessage)
        }
      }
    })

    it('throws ApiError with status and statusText when JSON parse fails', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        json: async () => {
          throw new Error('Invalid JSON')
        },
      })

      try {
        await fetchApi('/users')
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError)
        if (error instanceof ApiError) {
          expect(error.status).toBe(400)
          expect(error.statusText).toBe('Bad Request')
          expect(error.message).toBe('400 Bad Request')
        }
      }
    })

    it('includes custom headers in request', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({}),
      })

      await fetchApi('/users', {
        headers: {
          Authorization: 'Bearer token',
        },
      })

      expect(global.fetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer token',
          },
        })
      )
    })

    it('includes custom request options', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 201,
        json: async () => ({}),
      })

      await fetchApi('/users', {
        method: 'POST',
        body: JSON.stringify({ name: 'Test' }),
      })

      expect(global.fetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ name: 'Test' }),
          headers: expect.objectContaining({
            'Content-Type': 'application/json',
          }),
        })
      )
    })
  })

  describe('API_BASE_URL', () => {
    // These env and module resets complement the fetch restoration above and
    // src/test/setup.ts's afterEach MSW handler and mock-data reset.
    afterEach(() => {
      vi.unstubAllEnvs()
      vi.resetModules()
    })

    const loadApiBase = async (dev: boolean, apiUrl?: string) => {
      vi.unstubAllEnvs()
      vi.stubEnv('DEV', dev)
      vi.stubEnv('VITE_API_URL', apiUrl)
      vi.resetModules()
      return (await import('../client')).API_BASE_URL
    }

    it.each([undefined, '', 'https://api.example.test/v1'] as const)(
      'keeps development on /api with API URL %s',
      async (apiUrl) => expect(await loadApiBase(true, apiUrl)).toBe('/api')
    )

    it('resolves an explicit production API base and trims trailing slashes', async () => {
      expect(await loadApiBase(false, 'https://api.example.test/v1/')).toBe(
        'https://api.example.test/v1'
      )
    })

    it('resolves the production /api base against the current origin', async () => {
      expect(await loadApiBase(false, '/api')).toBe(`${window.location.origin}/api`)
    })

    it.each([undefined, ''] as const)(
      'defaults cleared production URLs to same-origin /api (%s)',
      async (apiUrl) =>
        expect(await loadApiBase(false, apiUrl)).toBe(`${window.location.origin}/api`)
    )
  })

  describe('ApiError', () => {
    it('creates error with status and statusText', () => {
      const error = new ApiError(404, 'Not Found')

      expect(error).toBeInstanceOf(Error)
      expect(error.name).toBe('ApiError')
      expect(error.status).toBe(404)
      expect(error.statusText).toBe('Not Found')
      expect(error.message).toBe('404 Not Found')
    })

    it('creates error with custom message', () => {
      const customMessage = 'User not found'
      const error = new ApiError(404, 'Not Found', customMessage)

      expect(error.message).toBe(customMessage)
      expect(error.status).toBe(404)
      expect(error.statusText).toBe('Not Found')
    })

    it('is throwable and catchable', () => {
      expect(() => {
        throw new ApiError(500, 'Internal Server Error')
      }).toThrow(ApiError)
    })
  })

  describe('Organization header injection', () => {
    const VALID_UUID = '550e8400-e29b-41d4-a716-446655440000'
    const INVALID_UUID = 'not-a-uuid'

    beforeEach(() => {
      localStorage.clear()
    })

    it('injects X-Selected-Org header when valid org is selected', async () => {
      localStorage.setItem('selectedOrganizationId', VALID_UUID)

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({}),
      })

      await fetchApi('/test')

      expect(global.fetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          headers: expect.objectContaining({
            'X-Selected-Org': VALID_UUID,
          }),
        })
      )
    })

    it('does not inject X-Selected-Org header when no org is selected', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({}),
      })

      await fetchApi('/test')

      expect(global.fetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          headers: expect.not.objectContaining({
            'X-Selected-Org': expect.anything(),
          }),
        })
      )
    })

    it('clears invalid organization IDs from localStorage', async () => {
      localStorage.setItem('selectedOrganizationId', INVALID_UUID)
      const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({}),
      })

      await fetchApi('/test')

      expect(localStorage.getItem('selectedOrganizationId')).toBeNull()
      expect(consoleWarnSpy).toHaveBeenCalledWith(
        'Invalid organization ID in localStorage, clearing:',
        INVALID_UUID
      )

      consoleWarnSpy.mockRestore()
    })

    it('clears organization on 403 error with org-related detail', async () => {
      localStorage.setItem('selectedOrganizationId', VALID_UUID)

      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        statusText: 'Forbidden',
        json: async () => ({ detail: ['User is not a member of the selected organization'] }),
      })

      try {
        await fetchApi('/test')
      } catch {
        // Expected to throw
      }

      expect(localStorage.getItem('selectedOrganizationId')).toBeNull()
    })

    it('emits org:cleared event on 403 org error', async () => {
      localStorage.setItem('selectedOrganizationId', VALID_UUID)

      const eventSpy = vi.fn()
      window.addEventListener('org:cleared', eventSpy)

      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        statusText: 'Forbidden',
        json: async () => ({ detail: 'Invalid organization access' }),
      })

      try {
        await fetchApi('/test')
      } catch {
        // Expected to throw
      }

      expect(eventSpy).toHaveBeenCalled()
      window.removeEventListener('org:cleared', eventSpy)
    })

    it('injects valid and clears invalid organization IDs for multipart requests', async () => {
      localStorage.setItem('selectedOrganizationId', VALID_UUID)
      const formData = new FormData()
      const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({}),
      })

      await fetchApiFormData('/documents', formData)

      expect(global.fetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          method: 'POST',
          body: formData,
          credentials: 'include',
          headers: { 'X-Selected-Org': VALID_UUID },
        })
      )
      localStorage.setItem('selectedOrganizationId', INVALID_UUID)
      await fetchApiFormData('/documents', new FormData())

      expect(localStorage.getItem('selectedOrganizationId')).toBeNull()
      expect(consoleWarnSpy).toHaveBeenCalledWith(
        'Invalid organization ID in localStorage, clearing:',
        INVALID_UUID
      )
      consoleWarnSpy.mockRestore()
    })
  })

  describe('documents API and shared MSW collection', () => {
    it('paginates the shared collection and returns later uploads', async () => {
      const initial = await documentsApi.list()
      expect(initial).toMatchObject({ page: 1, size: 10, total: mockDocuments.length })

      const page = await documentsApi.list({ page: 1, size: 2 })
      expect(page.items).toHaveLength(2)
      expect(page.pages).toBe(Math.ceil(mockDocuments.length / 2))

      const file = new File(['document contents'], 'upload.txt', { type: 'text/plain' })
      const uploaded = await documentsApi.upload(file, 'test-organization')
      const result = await documentsApi.list({ page: 1, size: 100 })

      expect(uploaded.filename).toBe('upload.txt')
      expect(result.items).toContainEqual(uploaded)
      expect(result.total).toBe(mockDocuments.length + 1)
      await expect(fetchApiFormData('/documents', new FormData())).rejects.toMatchObject({
        status: 422,
      })
    })
  })
})
