import { act, cleanup, screen, waitFor } from '@testing-library/react'
import { Suspense, use, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import { renderWithProviders } from '@/test/utils'
import { handOffAccountFocus } from '../accountFocus'
import { UserMenu } from '../UserMenu'

const KEY = 'account-focus-handoff'
const account = () => screen.getByRole('button', { name: /Account menu/ })

/** A hand-off as the document before a reload leaves it. */
const handOffBeforeReload = () => sessionStorage.setItem(KEY, '0')

describe('account focus hand-off', () => {
  beforeEach(() => {
    sessionStorage.clear()
    resetMockAuth()
    createMockProvider().login()
  })

  afterEach(() => {
    cleanup()
    sessionStorage.clear()
    resetMockAuth()
  })

  it('is taken once by the header menu of the reloaded document', () => {
    handOffBeforeReload()
    renderWithProviders(<UserMenu receivesFocus />)
    expect(account()).toHaveFocus()

    cleanup()
    renderWithProviders(<UserMenu receivesFocus />)

    expect(document.body).toHaveFocus()
  })

  it('is kept while the document that made it may still reload', () => {
    handOffAccountFocus()
    renderWithProviders(<UserMenu receivesFocus />)
    expect(account()).toHaveFocus()

    cleanup()
    renderWithProviders(<UserMenu receivesFocus />)

    expect(account()).toHaveFocus()
  })

  it('takes focus again when Suspense shows the menu after hiding it', async () => {
    let arrive: () => void = () => {}
    const page = new Promise<void>((resolve) => {
      arrive = resolve
    })
    let load: () => void = () => {}
    function Page(): null {
      const [isLoading, setLoading] = useState(false)
      load = () => setLoading(true)
      if (isLoading) use(page)
      return null
    }
    handOffBeforeReload()
    renderWithProviders(
      <Suspense fallback={<p>Loading page</p>}>
        <UserMenu receivesFocus />
        <Page />
      </Suspense>
    )
    expect(account()).toHaveFocus()

    act(() => load())
    expect(screen.getByText('Loading page')).toBeVisible()
    // A browser drops focus from a hidden subtree; jsdom leaves it in place.
    act(() => (document.activeElement as HTMLElement).blur())
    await act(async () => arrive())

    await waitFor(() => expect(account()).toHaveFocus())
  })

  it('is left alone by every other account menu', () => {
    handOffBeforeReload()

    renderWithProviders(<UserMenu />)

    expect(document.body).toHaveFocus()
    expect(sessionStorage.getItem(KEY)).toBe('0')
  })

  it('does not take focus from what the user is on', () => {
    handOffBeforeReload()
    const field = document.body.appendChild(document.createElement('input'))
    field.focus()

    renderWithProviders(<UserMenu receivesFocus />)

    expect(field).toHaveFocus()
    field.remove()
  })
})
