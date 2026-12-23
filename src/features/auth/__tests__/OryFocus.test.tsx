import { waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import observedFlows from '@/mocks/fixtures/ory.json'
import {
  browserFlow,
  cleanupOry,
  fillCredentials,
  LOGIN_UPDATE,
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

async function submit(mode: 'login' | 'registration', response: () => Response) {
  server.use(http.post(mode === 'login' ? LOGIN_UPDATE : REGISTRATION_UPDATE, response))
  const view = renderOry(`/${mode}`)
  await fillCredentials(view)
  const name = mode === 'login' ? /^sign in$/i : /create account/i
  view.getByRole('button', { name }).focus()
  await view.user.keyboard('{Enter}')
  return view
}

function rejected(change: (flow: ReturnType<typeof browserFlow>) => object) {
  return () => HttpResponse.json(change(browserFlow('login')), { status: 400 })
}

describe('OryFlowPage focus', () => {
  it('moves to the first invalid field after a validation response', async () => {
    const view = await submit(
      'login',
      rejected((flow) => ({
        ...flow,
        ui: {
          ...flow.ui,
          nodes: flow.ui.nodes.map((node) =>
            node.attributes.name === 'password'
              ? { ...node, messages: [{ id: 4000005, type: 'error', text: 'Too short.' }] }
              : node
          ),
        },
      }))
    )

    await waitFor(() => expect(view.getByLabelText(/password/i)).toHaveFocus())
    expect(view.getByLabelText(/password/i)).toHaveAccessibleDescription('Too short.')
  })

  it('moves to the form alert when no field is invalid, also for a repeated rejection', async () => {
    const view = await submit(
      'login',
      rejected((flow) => ({
        ...flow,
        ui: { ...flow.ui, messages: [observedFlows.loginValidation.error] },
      }))
    )
    await waitFor(() => expect(view.getByRole('alert')).toHaveFocus())

    view.getByLabelText(/password/i).focus()
    await view.user.keyboard('{Enter}')

    await waitFor(() => expect(view.getByRole('alert')).toHaveFocus())
  })

  it('moves to the submission error after a server error', async () => {
    const view = await submit('login', () => new HttpResponse(null, { status: 500 }))

    await waitFor(() => expect(view.getByRole('alert')).toHaveFocus())
  })

  it('keeps focus on the heading through an expiry and a restart', async () => {
    const view = await submit('login', () => new HttpResponse(null, { status: 410 }))
    const heading = () => view.getByRole('heading', { level: 1 })

    const restart = await view.findByRole('button', { name: /start a new sign in/i })
    await waitFor(() => expect(heading()).toHaveFocus())
    restart.focus()
    await view.user.keyboard('{Enter}')

    await view.findByLabelText(/e-mail/i)
    expect(heading()).toHaveFocus()
  })

  it.each([
    ['unknown outcome', () => HttpResponse.error(), /sign in to check/i],
    ['account created', () => HttpResponse.json({}), /^sign in$/i],
  ])('moves to the heading for the %s screen', async (_label, response, link) => {
    const view = await submit('registration', response)

    await view.findByRole('link', { name: link })
    await waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveFocus())
  })
})
