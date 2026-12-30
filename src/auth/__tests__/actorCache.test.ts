import { act, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { documentKeys } from '@/hooks/useDocuments'
import { membershipKeys } from '@/hooks/useMemberships'
import { organizationKeys } from '@/hooks/useOrganizations'
import { userKeys } from '@/hooks/useUsers'
import { DEV_USER, replaceSessionFromAnotherTab } from '@/test/userMenu'
import { createRetainedQueryClient, renderHookWithProviders } from '@/test/utils'
import { createMockProvider, resetMockAuth } from '../providers/mock'
import { useAuth } from '../useAuth'

const NEXT_ACTOR = 'next-actor'

describe('cached data on an actor change', () => {
  beforeEach(() => {
    localStorage.clear()
    resetMockAuth()
    createMockProvider().login()
  })

  afterEach(() => {
    resetMockAuth()
    localStorage.clear()
  })

  it('removes what the previous actor read and keeps the new actor’s', async () => {
    const queryClient = createRetainedQueryClient()
    const { result, unmount } = renderHookWithProviders(() => useAuth(), { queryClient })
    await waitFor(() => expect(result.current.user?.id).toBe(DEV_USER.id))

    const actorKeys = (actorId: string) => [
      userKeys.list({ page: 1 }, actorId, null),
      userKeys.detail('user-1', actorId, null),
      organizationKeys.list({ page: 1 }, actorId, null),
      organizationKeys.detail('organization-1', actorId, null),
      organizationKeys.discovery(actorId, null),
    ]
    // These keys name no actor, so nothing of them can be kept.
    const unscopedKeys = [
      documentKeys.detail('document-1'),
      membershipKeys.list({ page: 1 }),
      membershipKeys.detail('membership-1'),
    ]
    const previous = [...actorKeys(DEV_USER.id), ...unscopedKeys]
    for (const key of [...previous, ...actorKeys(NEXT_ACTOR)]) {
      queryClient.setQueryData(key, { seeded: true })
    }

    act(() => replaceSessionFromAnotherTab(NEXT_ACTOR))
    await waitFor(() => expect(result.current.user?.id).toBe(NEXT_ACTOR))

    await waitFor(() => {
      for (const key of previous) {
        expect(queryClient.getQueryData(key), JSON.stringify(key)).toBeUndefined()
      }
    })
    for (const key of actorKeys(NEXT_ACTOR)) {
      expect(queryClient.getQueryData(key), JSON.stringify(key)).toEqual({ seeded: true })
    }

    unmount()
    queryClient.clear()
  })
})
