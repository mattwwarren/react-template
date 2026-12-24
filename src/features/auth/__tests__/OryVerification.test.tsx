import { act, waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { recheckOrySession } from '@/auth/providers/ory'
import {
  cleanupOry,
  fillCredentials,
  LOGIN_UPDATE,
  type Mode,
  REGISTRATION_UPDATE,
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
const UPDATE = { login: LOGIN_UPDATE, registration: REGISTRATION_UPDATE }
const SUBMIT = { login: /^sign in$/i, registration: /create account/i }

/** A submit that succeeds, followed by whoami answering from `whoami` in order. */
async function submitThenVerify(mode: Mode, whoami: Array<() => Response | Promise<Response>>) {
  const writes = { count: 0 }
  let submitted = false
  server.use(
    http.get(WHOAMI, () => {
      if (!submitted) return signedOut()
      const next = whoami.length > 1 ? whoami.shift() : whoami[0]
      return next?.() ?? signedOut()
    }),
    http.post(UPDATE[mode], () => {
      writes.count += 1
      submitted = true
      return HttpResponse.json({ identity: { id: 'ory-user' } })
    })
  )
  const view = renderOry({ pathname: `/${mode}`, state: FROM_USERS })
  await fillCredentials(view)
  await view.user.click(view.getByRole('button', { name: SUBMIT[mode] }))
  return { view, writes }
}

describe('OryFlowPage session verification', () => {
  it('announces progress and sends the write once while the session is verified', async () => {
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const { view, writes } = await submitThenVerify('login', [
      async () => {
        await held
        return sessionResponse()
      },
    ])

    expect(await view.findByText('Checking your session…')).toBeInTheDocument()
    const button = view.getByRole('button', { name: /working/i })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    await view.user.click(button)
    await view.user.type(view.getByLabelText(/password/i), '{Enter}')
    expect(writes.count).toBe(1)

    release()
    expect(await view.findByRole('heading', { name: 'Users' })).toBeInTheDocument()
  })

  it.each([
    ['login', 'Signing in…'],
    ['registration', 'Creating your account…'],
  ] as const)('announces the pending %s request', async (mode, message) => {
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    server.use(
      http.post(UPDATE[mode], async () => {
        await held
        return new HttpResponse(null, { status: 500 })
      })
    )
    const view = renderOry(`/${mode}`)
    await fillCredentials(view)

    await view.user.click(view.getByRole('button', { name: SUBMIT[mode] }))

    expect(view.getByRole('status')).toHaveTextContent(message)
    release()
    expect(await view.findByRole('alert')).toHaveTextContent(/could not submit/i)
    expect(view.getByRole('status')).toBeEmptyDOMElement()
  })

  it('keeps "Retry verification" single-flight and announces it', async () => {
    let checks = 0
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const failing = () => new HttpResponse(null, { status: 500 })
    const { view, writes } = await submitThenVerify('login', [
      failing,
      async () => {
        checks += 1
        await held
        return sessionResponse()
      },
    ])
    const retry = await view.findByRole('button', { name: /retry verification/i })

    await view.user.click(retry)
    await view.user.click(retry)

    expect(view.getByText('Checking your session…')).toBeInTheDocument()
    await waitFor(() => expect(checks).toBe(1))
    release()
    expect(await view.findByRole('heading', { name: 'Users' })).toBeInTheDocument()
    expect(checks).toBe(1)
    expect(writes.count).toBe(1)
  })

  it('recovers from a transport failure without writing again', async () => {
    const { view, writes } = await submitThenVerify('login', [
      () => HttpResponse.error(),
      sessionResponse,
    ])

    await view.user.click(await view.findByRole('button', { name: /retry verification/i }))

    expect(await view.findByRole('heading', { name: 'Users' })).toBeInTheDocument()
    expect(writes.count).toBe(1)
  })

  it('announces a repeated retry failure by inserting the alert again', async () => {
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const failing = () => new HttpResponse(null, { status: 500 })
    const { view, writes } = await submitThenVerify('login', [
      failing,
      async () => {
        await held
        return failing()
      },
    ])
    const first = await view.findByRole('alert')

    await view.user.click(view.getByRole('button', { name: /retry verification/i }))

    expect(view.queryByRole('alert')).not.toBeInTheDocument()
    release()
    const second = await view.findByRole('alert')
    expect(second).toHaveTextContent(/could not verify your ory session/i)
    expect(second).not.toBe(first)
    expect(writes.count).toBe(1)
  })

  it('announces a repeated initial verification failure again', async () => {
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let checks = 0
    server.use(
      http.get(WHOAMI, async () => {
        checks += 1
        if (checks > 1) await held
        return new HttpResponse(null, { status: 500 })
      })
    )
    const view = renderOry('/login')
    const first = await view.findByRole('alert')

    await view.user.click(view.getByRole('button', { name: /retry verification/i }))

    expect(view.queryByRole('alert')).not.toBeInTheDocument()
    release()
    const second = await view.findByRole('alert')
    expect(second).toHaveTextContent(/verify/i)
    expect(second).not.toBe(first)
  })

  it.each(['login', 'registration'] as const)(
    'offers to retry verification once when the %s session check fails',
    async (mode) => {
      const { view } = await submitThenVerify(mode, [() => new HttpResponse(null, { status: 500 })])

      expect(await view.findByRole('button', { name: /retry verification/i })).toBeInTheDocument()
      expect(view.getAllByRole('alert')).toHaveLength(1)
      expect(view.queryByText(/account created/i)).not.toBeInTheDocument()
    }
  )

  it('reports account creation when registration leaves the visitor signed out', async () => {
    const { view } = await submitThenVerify('registration', [signedOut])

    expect(await view.findByText('Account created. Sign in to continue.')).toBeInTheDocument()
    expect(view.getByRole('link', { name: /^sign in$/i })).toBeInTheDocument()
  })

  it('reports account creation when a retried check finds no session', async () => {
    const { view } = await submitThenVerify('registration', [
      () => new HttpResponse(null, { status: 500 }),
      signedOut,
    ])

    await view.user.click(await view.findByRole('button', { name: /retry verification/i }))

    expect(await view.findByText('Account created. Sign in to continue.')).toBeInTheDocument()
    expect(view.getByRole('link', { name: /^sign in$/i })).toBeInTheDocument()
    expect(view.queryByRole('alert')).not.toBeInTheDocument()
    expect(view.queryByLabelText(/password/i)).not.toBeInTheDocument()
  })

  it('returns to the protected destination when registration creates a session', async () => {
    const { view } = await submitThenVerify('registration', [sessionResponse])

    expect(await view.findByRole('heading', { name: 'Users' })).toBeInTheDocument()
  })

  it('says nothing when a newer session check supersedes its own', async () => {
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let checks = 0
    const hold = async () => {
      checks += 1
      await held
      return signedOut()
    }
    const { view } = await submitThenVerify('login', [hold])
    await waitFor(() => expect(checks).toBe(1))

    const newer = recheckOrySession()
    release()
    await act(async () => {
      await newer
    })

    await waitFor(() => expect(view.queryByText('Checking your session…')).not.toBeInTheDocument())
    expect(view.queryByRole('alert')).not.toBeInTheDocument()
  })
})
