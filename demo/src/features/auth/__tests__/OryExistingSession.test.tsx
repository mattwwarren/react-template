import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import observedFlows from '@/mocks/fixtures/ory.json'
import {
  cleanupOry,
  FIRST_RENDER,
  LOGIN_BROWSER,
  REGISTRATION_BROWSER,
  renderOry,
  sessionResponse,
  signedOut,
  stubOryEnv,
  useSignedOutKratos,
  WHOAMI,
} from '@/test/ory'
import { server } from '@/test/setup'

beforeEach(() => {
  stubOryEnv()
  useSignedOutKratos()
})

afterEach(cleanupOry)

/** Kratos refuses the flow; whoami is signed out first, then answers with `recheck`. */
function refuseFlow(recheck: () => Response | Promise<Response>) {
  const calls = { checks: 0, flows: 0 }
  const refuse = () => {
    calls.flows += 1
    return HttpResponse.json(observedFlows.sessionAlreadyAvailable, { status: 400 })
  }
  server.use(
    http.get(WHOAMI, () => {
      calls.checks += 1
      return calls.checks === 1 ? signedOut() : recheck()
    }),
    http.get(LOGIN_BROWSER, refuse),
    http.get(REGISTRATION_BROWSER, refuse)
  )
  return calls
}

const status = (code: number) => () => new HttpResponse(null, { status: code })

describe('OryFlowPage when an existing session cannot be verified', () => {
  it('shows progress while the session is checked', async () => {
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    refuseFlow(async () => {
      await held
      return sessionResponse()
    })

    const view = renderOry('/login')

    expect(await view.findByText('Checking your session…', {}, FIRST_RENDER)).toBeInTheDocument()
    release()
    expect(await view.findByRole('heading', { name: 'Home' }, FIRST_RENDER)).toBeInTheDocument()
  })

  it.each([
    ['/login', 403, /another verification step/i],
    ['/login', 500, /could not verify your ory session/i],
    ['/registration', 500, /could not verify your ory session/i],
  ])('offers to retry on %s when the check answers %i', async (path, code, message) => {
    const calls = refuseFlow(status(code))
    const view = renderOry(path)

    expect(await view.findByRole('alert')).toHaveTextContent(message)
    await view.user.click(view.getByRole('button', { name: /retry verification/i }))

    expect(await view.findByRole('alert')).toHaveTextContent(message)
    expect(calls.checks).toBe(3)
  })

  it.each([
    ['/login', /start a new sign in/i],
    ['/registration', /start a new registration/i],
  ])('offers a fresh start on %s when the check finds no session', async (path, restart) => {
    const calls = refuseFlow(signedOut)
    const view = renderOry(path)

    expect(await view.findByRole('alert')).toHaveTextContent(/session could not be confirmed/i)
    expect(view.queryByText(/account created/i)).not.toBeInTheDocument()
    await view.user.click(view.getByRole('button', { name: restart }))

    expect(await view.findByRole('alert')).toHaveTextContent(/session could not be confirmed/i)
    expect(calls.flows).toBe(2)
  })

  it('reports no session after a retry without claiming an account was created', async () => {
    let checks = 0
    refuseFlow(() => {
      checks += 1
      return checks === 1 ? status(500)() : signedOut()
    })
    const view = renderOry('/registration')

    await view.user.click(await view.findByRole('button', { name: /retry verification/i }))

    expect(
      await view.findByRole('button', { name: /start a new registration/i })
    ).toBeInTheDocument()
    expect(view.queryByText(/account created/i)).not.toBeInTheDocument()
  })
})
