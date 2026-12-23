import { QueryClient, skipToken, useQuery } from '@tanstack/react-query'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DEFAULT_USER } from '@/auth/providers/mock'
import type { AuthUser } from '@/auth/types'
import { renderWithProviders } from '@/test/utils'
import { onLogoutSuccess, sessionKey } from './session-logout'

function SessionReader({
  onLogout,
  queryFn = skipToken,
}: {
  onLogout: () => void
  queryFn?: () => Promise<AuthUser | null>
}) {
  const { data } = useQuery<AuthUser | null>({
    queryKey: sessionKey,
    queryFn,
    staleTime: Infinity,
  })

  const status =
    data === null ? 'Logged out' : data === undefined ? 'Session unavailable' : data.name

  return (
    <>
      <output>{status}</output>
      <button type="submit" onClick={onLogout}>
        Logout
      </button>
    </>
  )
}

describe('session logout example', () => {
  it('updates a mounted session reader and removes other queries after logout', async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: Infinity },
        mutations: { retry: false },
      },
    })
    const sessionDetails = { theme: 'dark' }
    const users = [{ id: 'other-user' }]

    queryClient.setQueryData(['session'], DEFAULT_USER)
    queryClient.setQueryData(['session', 'details'], sessionDetails)
    queryClient.setQueryData(['users'], users)

    renderWithProviders(<SessionReader onLogout={() => void onLogoutSuccess(queryClient)} />, {
      queryClient,
      withAuth: false,
    })

    const status = screen.getByRole('status')
    expect(status).toHaveTextContent(DEFAULT_USER.name)
    expect(queryClient.getQueryData(sessionKey)).toEqual(DEFAULT_USER)
    expect(queryClient.getQueryData(['session', 'details'])).toEqual(sessionDetails)
    expect(queryClient.getQueryData(['users'])).toEqual(users)

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Logout' }))

    await waitFor(() => expect(status).toHaveTextContent('Logged out'))
    expect(screen.getByRole('status')).toBe(status)
    expect(queryClient.getQueryData(sessionKey)).toBeNull()
    expect(queryClient.getQueryData(['session', 'details'])).toBeUndefined()
    expect(queryClient.getQueryData(['users'])).toBeUndefined()
  })

  it('stays logged out when a session fetch pending at logout resolves later', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    })
    let answerFetch: (user: AuthUser) => void = () => {}
    const queryFn = vi.fn(
      () =>
        new Promise<AuthUser>((resolve) => {
          answerFetch = resolve
        })
    )
    queryClient.setQueryData(sessionKey, DEFAULT_USER)

    renderWithProviders(
      <SessionReader queryFn={queryFn} onLogout={() => void onLogoutSuccess(queryClient)} />,
      { queryClient, withAuth: false }
    )

    const refetch = queryClient.refetchQueries({ queryKey: sessionKey, exact: true })
    expect(queryFn).toHaveBeenCalledTimes(1)

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Logout' }))
    const status = screen.getByRole('status')
    await waitFor(() => expect(status).toHaveTextContent('Logged out'))

    await act(async () => {
      answerFetch(DEFAULT_USER)
      await refetch
      // Query observers are notified on a later task.
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(status).toHaveTextContent('Logged out')
    expect(queryClient.getQueryData(sessionKey)).toBeNull()
  })
})
