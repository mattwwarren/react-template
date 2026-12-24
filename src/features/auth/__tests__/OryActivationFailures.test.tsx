import { screen } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanupOry, RECOVERY_UPDATE, renderOryActivation, stubOryEnv, WHOAMI } from '@/test/ory'
import { RECOVERY_ID, submitCode } from '@/test/oryActivation'
import { server } from '@/test/setup'

beforeEach(stubOryEnv)

afterEach(() => {
  cleanupOry()
  sessionStorage.clear()
})

describe('Ory invite activation failures', () => {
  it('asks to check the invitation when the code write was lost and nobody is signed in', async () => {
    server.use(
      http.post(RECOVERY_UPDATE, () => HttpResponse.error()),
      http.get(WHOAMI, () => new HttpResponse(null, { status: 401 }))
    )
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
    await submitCode(view.user)

    expect(await screen.findByRole('alert')).toHaveTextContent(/could not confirm the code/i)
    expect(screen.getByLabelText(/recovery code/i)).toBeInTheDocument()
  })
})
