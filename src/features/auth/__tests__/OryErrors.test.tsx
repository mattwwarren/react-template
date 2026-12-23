import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  cleanupOry,
  fillCredentials,
  LOGIN_UPDATE,
  renderOry,
  stubOryEnv,
  useSignedOutKratos,
} from '@/test/ory'
import { server } from '@/test/setup'

beforeEach(() => {
  stubOryEnv()
  useSignedOutKratos()
})

afterEach(cleanupOry)

async function submitLogin(response: () => Response) {
  let writes = 0
  server.use(
    http.post(LOGIN_UPDATE, () => {
      writes += 1
      return response()
    })
  )
  const view = renderOry('/login')
  await fillCredentials(view)
  await view.user.click(view.getByRole('button', { name: /^sign in$/i }))
  return { view, writes: () => writes }
}

describe('OryFlowPage submission errors', () => {
  it.each([
    ['a server error', () => new HttpResponse(null, { status: 500 })],
    ['a network failure', () => HttpResponse.error()],
    ['an unreadable 400', () => new HttpResponse('nope', { status: 400 })],
  ])('keeps the form and typed values after %s', async (_label, response) => {
    const { view, writes } = await submitLogin(response)

    expect(await view.findByRole('alert')).toHaveTextContent('We could not submit this form.')
    expect(view.getByLabelText(/e-mail/i)).toHaveValue('person@example.test')
    expect(view.queryByRole('button', { name: /start a new/i })).not.toBeInTheDocument()

    await view.user.click(view.getByRole('button', { name: /^sign in$/i }))
    expect(writes()).toBe(2)
  })

  it('offers a restart when the flow expires on submit', async () => {
    const { view } = await submitLogin(() => new HttpResponse(null, { status: 410 }))

    expect(await view.findByRole('button', { name: /start a new sign in/i })).toBeInTheDocument()
    await view.user.click(view.getByRole('button', { name: /start a new sign in/i }))
    expect(await view.findByLabelText(/e-mail/i)).toHaveValue('')
    expect(view.queryByRole('alert')).not.toBeInTheDocument()
  })
})
