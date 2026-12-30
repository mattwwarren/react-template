import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { AuthContext } from '@/auth/AuthContext'
import { SIGN_OUT_FAILED, writeSignOutAttempt } from '@/auth/signOutAttempt'
import type { AuthContextValue } from '@/auth/types'
import { useSignOut } from '../useSignOut'

/** The hook as it sees a provider that reports `error` in its state. */
function reportedError(error: string): string | null {
  const value: AuthContextValue = {
    user: null,
    isAuthenticated: false,
    isLoading: false,
    error,
    login: () => {},
    logout: () => {},
    readActorId: () => Promise.resolve(null),
  }
  const wrapper = ({ children }: { children: ReactNode }) => (
    <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
  )
  return renderHook(() => useSignOut(), { wrapper }).result.current.error
}

describe('useSignOut provider failures', () => {
  afterEach(() => writeSignOutAttempt(null))

  it('reports the failure a provider signals', () => {
    expect(reportedError(SIGN_OUT_FAILED)).toBe(SIGN_OUT_FAILED)
  })

  it('does not take another error that mentions signing out for a failed sign-out', () => {
    expect(reportedError('Your sign out link has expired.')).toBeNull()
  })
})
