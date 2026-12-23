import type { QueryClient } from '@tanstack/react-query'
import type { AuthUser } from '@/auth/types'

export const sessionKey = ['session'] as const

export function onLogoutSuccess(queryClient: QueryClient): void {
  queryClient.setQueryData<AuthUser | null>(sessionKey, null)
  queryClient.removeQueries({
    predicate: ({ queryKey }) => queryKey.length !== 1 || queryKey[0] !== sessionKey[0],
  })
}
