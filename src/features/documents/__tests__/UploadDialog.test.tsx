import { act, cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { organizationsApi } from '@/api/organizations'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import { clearSelectedOrganization, setSelectedOrganization } from '@/lib/organization'
import { mockOrganizations } from '@/mocks/factories'
import { renderWithProviders } from '@/test/utils'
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
})
