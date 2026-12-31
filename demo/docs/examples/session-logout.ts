import type { QueryClient } from '@tanstack/react-query'
import type { AuthUser } from '@/auth/types'

export const sessionKey = ['session'] as const

export async function onLogoutSuccess(queryClient: QueryClient): Promise<void> {
  // A fetch still in flight could resolve later and write the old user back.
  await queryClient.cancelQueries({ queryKey: sessionKey, exact: true })
  queryClient.setQueryData<AuthUser | null>(sessionKey, null)
  queryClient.removeQueries({
    predicate: ({ queryKey }) => queryKey.length !== 1 || queryKey[0] !== sessionKey[0],
  })
}
