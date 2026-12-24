import { screen } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getOryMockCounts } from '@/mocks/handlers/ory'
import { cleanupOry, renderOryActivation, stubOryEnv, WHOAMI } from '@/test/ory'
import { RECOVERY_ID, redeemCode, setPassword } from '@/test/oryActivation'
import { server } from '@/test/setup'

beforeEach(stubOryEnv)

afterEach(() => {
  cleanupOry()
  sessionStorage.clear()
})

async function reachPassword() {
  const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
  await redeemCode(view.user)
  return view
}

function signedOutFromNowOn() {
  server.use(http.get(WHOAMI, () => new HttpResponse(null, { status: 401 })))
}

describe('Ory invite activation exits', () => {
  it('writes nothing when the recovery session ended before the password write', async () => {
    const view = await reachPassword()
    signedOutFromNowOn()

    await setPassword(view.user)

    expect(await screen.findByRole('alert')).toHaveTextContent(/password was not changed/i)
    expect(await screen.findByRole('link', { name: /return to sign in/i })).toBeInTheDocument()
    expect(screen.queryByLabelText(/^password$/i)).not.toBeInTheDocument()
    expect(getOryMockCounts().passwordSubmissions).toBe(0)
  })
})
