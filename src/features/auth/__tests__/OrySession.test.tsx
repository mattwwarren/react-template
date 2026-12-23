import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import observedFlows from '@/mocks/fixtures/ory.json'
import {
  browserFlow,
  cleanupOry,
  fillCredentials,
  LOGIN_BROWSER,
  LOGIN_UPDATE,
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

const FROM_USERS = { from: { pathname: '/users' } }

function sessionExists() {
  return HttpResponse.json(observedFlows.sessionAlreadyAvailable, { status: 400 })
}

describe('OryFlowPage with an existing session', () => {
  it.each(['/login', '/registration'])(
    'redirects a signed-in visitor of %s without creating a flow',
    async (pathname) => {
      let created = 0
      const create = () => {
        created += 1
        return HttpResponse.json(browserFlow('login'))
      }
      server.use(
        http.get(WHOAMI, () => sessionResponse()),
        http.get(LOGIN_BROWSER, create),
        http.get(REGISTRATION_BROWSER, create)
      )

      const view = renderOry({ pathname, state: FROM_USERS })

      expect(await view.findByRole('heading', { name: 'Users' })).toBeInTheDocument()
      expect(created).toBe(0)
    }
  )

  it('rechecks the session when Kratos says one is already available', async () => {
    let checks = 0
    server.use(
      http.get(WHOAMI, () => {
        checks += 1
        return checks === 1 ? signedOut() : sessionResponse()
      }),
      http.get(LOGIN_BROWSER, sessionExists)
    )

    const view = renderOry({ pathname: '/login', state: FROM_USERS })

    expect(await view.findByRole('heading', { name: 'Users' })).toBeInTheDocument()
  })

  it('treats a submission rejected for an existing session as something to verify', async () => {
    let signedIn = false
    server.use(
      http.get(WHOAMI, () => (signedIn ? sessionResponse() : signedOut())),
      http.post(LOGIN_UPDATE, () => {
        signedIn = true
        return sessionExists()
      })
    )
    const view = renderOry({ pathname: '/login', state: FROM_USERS })

    await fillCredentials(view)
    await view.user.click(view.getByRole('button', { name: /^sign in$/i }))

    expect(await view.findByRole('heading', { name: 'Users' })).toBeInTheDocument()
  })
})
