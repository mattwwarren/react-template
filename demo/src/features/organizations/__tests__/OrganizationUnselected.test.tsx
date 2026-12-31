import { act, cleanup, screen, waitFor } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { holdForConsent } from '@/auth/consentHold'
import { writeConsentNotice } from '@/auth/consentNotice'
import { mockOrganizations } from '@/mocks/factories'
import { renderWithProviders } from '@/test/utils'
import { OrganizationUnselected } from '../OrganizationUnselected'

const PAUSED = 'Organization selection is paused until the account disable is finished.'

function renderUnselected() {
  const organization = mockOrganizations[0]
  if (!organization) throw new Error('Seeded organization required')
  renderWithProviders(
    <OrganizationUnselected
      organization={organization}
      read={{
        error: null,
        isError: false,
        errorUpdateCount: 0,
        refetch: () => Promise.resolve(),
      }}
      headingRef={createRef<HTMLHeadingElement>()}
    />,
    { withAuth: false }
  )
  return screen.getByRole('button', { name: 'Select organization' })
}

describe('OrganizationUnselected during self-disable', () => {
  afterEach(() => {
    cleanup()
    writeConsentNotice('')
  })

  it('pauses selection while the request is out, and says why', async () => {
    const release = holdForConsent()

    const select = renderUnselected()

    expect(select).toBeDisabled()
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(PAUSED))
    act(() => release())
    expect(select).toBeEnabled()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('leaves selection to the person while a message is unread', () => {
    writeConsentNotice('Read me.')

    expect(renderUnselected()).toBeEnabled()
  })
})
