import { onlineManager } from '@tanstack/react-query'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  browserFlow,
  cleanupOry,
  fillCredentials,
  LOGIN_BROWSER,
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
  it('shows a safe disabled-identity message without replaying credentials', async () => {
    const { view, writes } = await submitLogin(() =>
      HttpResponse.json(
        {
          error: {
            code: 401,
            status: 'Unauthorized',
            reason: 'This account was disabled.',
            message: 'identity is disabled',
          },
        },
        { status: 401 }
      )
    )

    expect(await view.findByRole('alert')).toHaveTextContent(
      'This account is disabled. Contact your administrator for help.'
    )
    expect(view.queryByText(/identity is disabled/i)).not.toBeInTheDocument()
    expect(view.getByLabelText(/e-mail/i)).toHaveValue('person@example.test')
    expect(writes()).toBe(1)
  })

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

describe('OryFlowPage while offline', () => {
  afterEach(() => onlineManager.setOnline(true))

  it.each([
    ['login', LOGIN_UPDATE, /^sign in$/i],
    ['registration', REGISTRATION_UPDATE, /create account/i],
  ] as const)('sends no %s and keeps the typed values', async (mode, update, name) => {
    let writes = 0
    server.use(
      http.post(update, () => {
        writes += 1
        return HttpResponse.error()
      })
    )
    const view = renderOry(`/${mode}`)
    await fillCredentials(view)
    onlineManager.setOnline(false)

    await view.user.click(view.getByRole('button', { name }))

    expect(await view.findByRole('alert')).toHaveTextContent(
      'Your device is offline, so nothing was sent.'
    )
    expect(view.getByLabelText(/e-mail/i)).toHaveValue('person@example.test')
    expect(view.getByLabelText(/password/i)).toHaveValue('synthetic-password')
    expect(writes).toBe(0)
  })

  it('says the device is offline when a flow cannot be loaded', async () => {
    server.use(http.get(LOGIN_BROWSER, () => HttpResponse.error()))
    onlineManager.setOnline(false)

    const view = renderOry('/login')

    const alert = await view.findByRole('alert')
    expect(alert).toHaveTextContent('Your device is offline. Reconnect and try again.')
    // The words describe the failure, so reconnecting alone does not change them.
    onlineManager.setOnline(true)
    expect(view.getByRole('alert')).toHaveTextContent('Your device is offline.')
    expect(view.getByRole('button', { name: /start a new sign in/i })).toBeInTheDocument()
  })

  it('keeps the load failure wording for a server failure while online', async () => {
    server.use(http.get(LOGIN_BROWSER, () => new HttpResponse(null, { status: 500 })))

    const view = renderOry('/login')

    expect(await view.findByRole('alert')).toHaveTextContent('The Ory flow could not be loaded.')
  })
})

function inputNode(group: string, name: string, type: string, value?: string) {
  return {
    type: 'input',
    group,
    attributes: { name, type, value, disabled: false, node_type: 'input' },
    messages: [],
    meta: {},
  }
}

describe('OryFlowPage unsupported methods', () => {
  function serve(change: (nodes: unknown[]) => unknown[]) {
    server.use(
      http.get(LOGIN_BROWSER, () => {
        const flow = browserFlow('login')
        return HttpResponse.json({ ...flow, ui: { ...flow.ui, nodes: change(flow.ui.nodes) } })
      })
    )
    return renderOry('/login')
  }

  it('explains other methods and leaves a complete password form usable', async () => {
    let writes = 0
    server.use(
      http.post(LOGIN_UPDATE, () => {
        writes += 1
        return new HttpResponse(null, { status: 500 })
      })
    )
    const view = serve((nodes) => [
      ...nodes,
      inputNode('oidc', 'provider', 'submit', 'google'),
      inputNode('passkey', 'passkey_login_trigger', 'button', 'x'),
    ])

    expect(await view.findByText(/other sign-in methods are not available/i)).toBeInTheDocument()
    expect(view.queryByLabelText(/passkey/i)).not.toBeInTheDocument()
    await fillCredentials(view)
    await view.user.click(view.getByRole('button', { name: /^sign in$/i }))
    await view.findByText(/could not submit/i)
    expect(writes).toBe(1)
  })

  it('blocks and explains a form without a password step', async () => {
    let writes = 0
    server.use(
      http.post(LOGIN_UPDATE, () => {
        writes += 1
        return HttpResponse.json({})
      })
    )
    const view = serve(() => [
      inputNode('default', 'csrf_token', 'hidden', 'csrf'),
      inputNode('default', 'identifier', 'text'),
      inputNode('code', 'method', 'submit', 'code'),
    ])

    expect(await view.findByRole('alert')).toHaveTextContent(/cannot complete this form/i)
    const button = view.getByRole('button', { name: /^sign in$/i })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    await view.user.click(button)
    expect(writes).toBe(0)
  })
})

describe('OryFlowPage configuration', () => {
  it.each([
    ['', /VITE_ORY_SDK_URL is required/],
    ['ftp://kratos.example.test', /VITE_ORY_SDK_URL must be/],
  ])('names the configuration problem for SDK URL "%s"', async (url, message) => {
    vi.stubEnv('VITE_ORY_SDK_URL', url)

    const view = renderOry('/login')

    expect(await view.findByRole('alert')).toHaveTextContent(message)
    expect(view.queryByText(/check the connection/i)).not.toBeInTheDocument()
  })
})
