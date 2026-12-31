import { act, cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { organizationsApi } from '@/api/organizations'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import { clearSelectedOrganization, setSelectedOrganization } from '@/lib/organization'
import { mockOrganizations } from '@/mocks/factories'
import { apiUrl } from '@/mocks/handlers/utils'
import { server } from '@/test/setup'
import { createTestQueryClient, renderWithProviders } from '@/test/utils'
import { UploadDialog } from '../UploadDialog'

describe('UploadDialog organization choices', () => {
  beforeEach(() => {
    cleanup()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: () => undefined,
    })
    Object.defineProperty(HTMLElement.prototype, 'hasPointerCapture', {
      configurable: true,
      value: () => false,
    })
    Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', {
      configurable: true,
      value: () => undefined,
    })
    Object.defineProperty(HTMLElement.prototype, 'releasePointerCapture', {
      configurable: true,
      value: () => undefined,
    })
    act(() => {
      resetMockAuth()
      createMockProvider().login()
      clearSelectedOrganization()
    })
  })

  afterEach(() => {
    cleanup()
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
    Reflect.deleteProperty(HTMLElement.prototype, 'hasPointerCapture')
    Reflect.deleteProperty(HTMLElement.prototype, 'setPointerCapture')
    Reflect.deleteProperty(HTMLElement.prototype, 'releasePointerCapture')
    resetMockAuth()
    clearSelectedOrganization()
  })

  it('marks disabled organizations and prevents selecting one for upload', async () => {
    const user = userEvent.setup()
    const organization = mockOrganizations[0]
    if (!organization) throw new Error('Seeded organization required')
    setSelectedOrganization(organization.id)
    await organizationsApi.disable(organization.id)
    renderWithProviders(<UploadDialog open onOpenChange={() => {}} />)

    await user.click(await screen.findByRole('combobox'))
    const choice = await screen.findByRole('option', { name: `${organization.name} (Disabled)` })
    expect(choice).toHaveAttribute('aria-disabled', 'true')
  })

  it('rechecks the chosen target on submit and sends nothing once it is disabled', async () => {
    const user = userEvent.setup()
    const organization = mockOrganizations[0]
    if (!organization) throw new Error('Seeded organization required')
    setSelectedOrganization(organization.id)
    let enabled = true
    let uploads = 0
    server.use(
      http.get(apiUrl('/organizations'), () =>
        HttpResponse.json({
          items: [{ ...organization, enabled, caller_role: 'owner' }],
          page: 1,
          size: 100,
          total: 1,
          pages: 1,
        })
      ),
      http.post(apiUrl('/documents'), () => {
        uploads += 1
        return new HttpResponse(null, { status: 500 })
      })
    )
    const queryClient = createTestQueryClient()
    renderWithProviders(<UploadDialog open onOpenChange={() => {}} />, { queryClient })

    await user.click(await screen.findByRole('combobox'))
    await user.click(await screen.findByRole('option', { name: organization.name }))
    await user.upload(screen.getByLabelText('File'), new File(['data'], 'notes.txt'))
    enabled = false
    await act(async () => queryClient.invalidateQueries())
    await user.click(screen.getByRole('button', { name: 'Upload' }))

    await act(async () => {})
    expect(uploads).toBe(0)
  })

  it('renders a labelled file input', () => {
    renderWithProviders(<UploadDialog open onOpenChange={() => {}} />)

    expect(screen.getByLabelText('File')).toHaveAttribute('type', 'file')
  })
})
