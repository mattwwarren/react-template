import { screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getSelectedOrganization, setSelectedOrganization } from '@/lib/organization'
import { getOryMockCounts, queueOrySessionIds, resetOryMocks } from '@/mocks/handlers/ory'
import { cleanupOry, renderOryActivation, stubOryEnv } from '@/test/ory'
import {
  ACTIVATION_PASSWORD,
  CLEANUP_RETRY_PASSWORD,
  RECOVERY_ID,
  REPLACEMENT_PASSWORD,
  redeemCode,
  setPassword,
} from '@/test/oryActivation'

beforeEach(() => {
  stubOryEnv()
  resetOryMocks()
})

afterEach(() => {
  cleanupOry()
  window.history.replaceState(null, '', '/')
})

describe('Ory invite activation', () => {
  it('sets a password once, ends the temporary session, clears the original selection and returns to sign in', async () => {
    setSelectedOrganization('org-original')
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
    await redeemCode(view.user)
    await setPassword(view.user, ACTIVATION_PASSWORD)

    expect(await screen.findByRole('button', { name: /^sign in$/i })).toBeInTheDocument()
    expect(getSelectedOrganization()).toBeNull()
    expect(getOryMockCounts()).toMatchObject({
      recoverySubmissions: 1,
      passwordSubmissions: 1,
      logoutFlowCreations: 1,
      logoutCompletions: 1,
    })
  })

  it('keeps a replacement session and its selection, and never starts logout for it', async () => {
    setSelectedOrganization('org-original')
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
    await redeemCode(view.user)
    await setPassword(view.user, REPLACEMENT_PASSWORD)

    expect(await screen.findByRole('alert')).toHaveTextContent(/sign-in changed during activation/i)
    expect(screen.queryByRole('button', { name: /^sign in$/i })).not.toBeInTheDocument()
    expect(getSelectedOrganization()).toBe('org-original')
    expect(getOryMockCounts()).toMatchObject({
      recoverySubmissions: 1,
      passwordSubmissions: 1,
      logoutFlowCreations: 0,
      logoutCompletions: 0,
    })
  })

  it('retries cleanup without replaying the password write', async () => {
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
    await redeemCode(view.user)
    await setPassword(view.user, CLEANUP_RETRY_PASSWORD)
    const retry = await screen.findByRole('button', { name: /retry cleanup/i })
    expect(getOryMockCounts().passwordSubmissions).toBe(1)

    await view.user.click(retry)

    expect(await screen.findByRole('button', { name: /^sign in$/i })).toBeInTheDocument()
    expect(getOryMockCounts()).toMatchObject({
      passwordSubmissions: 1,
      logoutFlowCreations: 2,
      logoutCompletionRequests: 2,
      logoutCompletions: 1,
    })
  })

  // Each entry lists the session reads after the password is submitted: the pre-write check,
  // then the cleanup reads in order.
  it.each([
    ['before the cleanup retry', ['same', 'same', 'same', 'same', 'other'], CLEANUP_RETRY_PASSWORD],
    ['between logout creation and completion', ['same', 'same', 'other'], ACTIVATION_PASSWORD],
  ])('leaves a session replaced %s signed in', async (_when, reads, password) => {
    setSelectedOrganization('org-original')
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
    await redeemCode(view.user)
    const ids = reads.map((read) =>
      read === 'other' ? 'synthetic-replacement-session-222' : 'synthetic-recovery-session-111'
    )
    queueOrySessionIds(ids)
    await setPassword(view.user, password)
    if (password === CLEANUP_RETRY_PASSWORD) {
      await view.user.click(await screen.findByRole('button', { name: /retry cleanup/i }))
    }

    expect(await screen.findByRole('alert')).toHaveTextContent(/sign-in changed during activation/i)
    expect(getSelectedOrganization()).toBe('org-original')
    expect(getOryMockCounts()).toMatchObject({
      passwordSubmissions: 1,
      logoutFlowCreations: 1,
      logoutCompletions: 0,
    })
  })
})
