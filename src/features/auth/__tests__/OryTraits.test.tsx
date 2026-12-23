import { waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  browserFlow,
  cleanupOry,
  fillCredentials,
  LOGIN_BROWSER,
  REGISTRATION_BROWSER,
  REGISTRATION_UPDATE,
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

/** Node shape captured from Kratos v1.3.1 for boolean and integer traits: no `value`. */
function trait(name: string, type: 'checkbox' | 'number', label: string) {
  return {
    type: 'input',
    group: 'password',
    attributes: { name, type, disabled: false, node_type: 'input' },
    messages: [],
    meta: { label: { id: 1070002, text: label, type: 'info' } },
  }
}

async function register(complete: (view: ReturnType<typeof renderOry>) => Promise<void>) {
  const bodies: unknown[] = []
  server.use(
    http.get(REGISTRATION_BROWSER, () => {
      const flow = browserFlow('registration')
      const nodes = [
        ...flow.ui.nodes,
        trait('traits.tos', 'checkbox', 'Accept terms'),
        trait('traits.age', 'number', 'Age'),
      ]
      return HttpResponse.json({ ...flow, ui: { ...flow.ui, nodes } })
    }),
    http.post(REGISTRATION_UPDATE, async ({ request }) => {
      bodies.push(await request.json())
      return new HttpResponse(null, { status: 500 })
    })
  )
  const view = renderOry('/registration')
  await fillCredentials(view)
  await complete(view)
  await view.user.click(view.getByRole('button', { name: /create account/i }))
  await waitFor(() => expect(bodies).toHaveLength(1))
  return bodies[0]
}

describe('OryFlowPage typed traits', () => {
  it('submits a checked box and a number as JSON booleans and numbers', async () => {
    const body = await register(async (view) => {
      await view.user.click(view.getByRole('checkbox', { name: 'Accept terms' }))
      await view.user.type(view.getByRole('spinbutton', { name: 'Age' }), '41')
    })

    expect(body).toMatchObject({
      traits: { email: 'person@example.test', tos: true, age: 41 },
    })
  })

  it('submits false for an unchecked box and omits an empty number', async () => {
    const body = await register(async () => {})

    expect(body).toMatchObject({ traits: { tos: false } })
    expect(body).not.toHaveProperty('traits.age')
  })

  it('keeps non-secret server values and never prefills the password', async () => {
    server.use(
      http.get(LOGIN_BROWSER, () => {
        const flow = browserFlow('login')
        const nodes = flow.ui.nodes.map((node) => {
          const { name } = node.attributes
          return name === 'identifier' || name === 'password'
            ? { ...node, attributes: { ...node.attributes, value: 'person@example.test' } }
            : node
        })
        return HttpResponse.json({ ...flow, ui: { ...flow.ui, nodes } })
      })
    )

    const view = renderOry('/login')

    expect(await view.findByLabelText(/e-mail/i)).toHaveValue('person@example.test')
    expect(view.getByLabelText(/password/i)).toHaveValue('')
  })
})
