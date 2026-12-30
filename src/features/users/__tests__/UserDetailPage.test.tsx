import { act, cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createMockProvider, resetMockAuth } from '@/auth/providers/mock'
import { mockUsers } from '@/mocks/factories'
import { apiUrl } from '@/mocks/handlers/utils'
import { server } from '@/test/setup'
import { renderWithProviders } from '@/test/utils'
import { UserDetailPage } from '../UserDetailPage'

function renderDetails(id: string) {
  return renderWithProviders(
    <Routes>
      <Route path="/users/:id" element={<UserDetailPage />} />
    </Routes>,
    { routerProps: { initialEntries: [`/users/${id}`] } }
  )
}

function refusal(detail: string, status = 403): Response {
  return HttpResponse.json({ detail }, { status })
}

/** Refuse the first read, then hold each later one until the test answers it. */
function heldReads() {
  let reads = 0
  let release: (response: Response) => void = () => {}
  server.use(
    http.get(apiUrl('/users/:id'), () => {
      reads += 1
      if (reads === 1) return refusal('First refusal.')
      return new Promise<Response>((resolve) => {
        release = resolve
      })
    })
  )
  return {
    reads: () => reads,
    answer: (response: Response) => act(async () => release(response)),
  }
}

describe('UserDetailPage failed read', () => {
  beforeEach(() => {
    cleanup()
    act(() => {
      resetMockAuth()
      createMockProvider().login()
    })
  })

  afterEach(() => {
    cleanup()
    resetMockAuth()
  })

  it('reports a missing user as not found, with nothing to retry', async () => {
    server.use(http.get(apiUrl('/users/:id'), () => refusal('User not found', 404)))

    renderDetails('missing')

    expect(await screen.findByRole('heading', { name: 'User not found' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('announces a failed read, holds its retry, and lands on the user', async () => {
    const user = userEvent.setup()
    const account = mockUsers[0]
    if (!account) throw new Error('Seeded user required')
    const held = heldReads()
    renderDetails(account.id)

    expect(await screen.findByRole('alert')).toHaveTextContent('First refusal.')
    expect(screen.getByRole('heading', { name: 'User details unavailable' })).toBeVisible()
    expect(screen.getByRole('link', { name: 'Back to users' })).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Retry' }))

    const pending = screen.getByRole('button', { name: 'Retrying...' })
    expect(pending).toHaveFocus()
    expect(screen.getByRole('alert')).toHaveTextContent('First refusal.')
    await waitFor(() => expect(held.reads()).toBe(2))
    await held.answer(refusal('Second refusal.'))

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Second refusal.'))
    const retry = await screen.findByRole('button', { name: 'Retry' })
    expect(retry).toBe(pending)
    expect(retry).toHaveFocus()
    await user.click(retry)
    await waitFor(() => expect(held.reads()).toBe(3))
    await held.answer(HttpResponse.json(account))

    const heading = await screen.findByRole('heading', { name: account.name })
    await waitFor(() => expect(heading).toHaveFocus())
  })

  it('says the user shown is stale when a refresh fails, and recovers on retry', async () => {
    const user = userEvent.setup()
    const account = mockUsers[0]
    if (!account) throw new Error('Seeded user required')
    const { queryClient } = renderDetails(account.id)
    const heading = await screen.findByRole('heading', { name: account.name, level: 1 })

    server.use(http.get(apiUrl('/users/:id'), () => refusal('Read failed.'), { once: true }))
    await act(() => queryClient.invalidateQueries())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'User details could not be refreshed; showing earlier data: Read failed.'
    )
    expect(heading).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Retry User details' }))

    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    expect(heading).toHaveFocus()
  })

  it('moves focus to the not-found heading when a retry finds no user', async () => {
    const user = userEvent.setup()
    const held = heldReads()
    renderDetails('missing')

    await user.click(await screen.findByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(held.reads()).toBe(2))
    await held.answer(refusal('User not found', 404))

    const heading = await screen.findByRole('heading', { name: 'User not found' })
    await waitFor(() => expect(heading).toHaveFocus())
  })
})
