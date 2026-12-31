import {
  Configuration,
  FetchError,
  FrontendApi,
  RecoveryFlowFromJSON,
  ResponseError,
  SettingsFlowFromJSON,
} from '@ory/client-fetch'
import { HttpResponse, http } from 'msw'
import { afterEach, describe, expect, it } from 'vitest'
import { server } from '@/test/setup'
import {
  activationFormFields,
  activationSafeMessage,
  bindOryActivationSession,
  compareOryActivationSession,
  isOryRecoverySession,
  recoveryRedirectFlowId,
  settingsFlowIdentity,
} from '../oryActivation'
import { isOryTransportFailure, oryResponseBody, oryResponseStatus } from '../oryResponse'

const ORY = 'https://kratos.example.test'
const APP_ORIGIN = 'https://app.example.test'

function session(id: string, identityId = 'identity-1') {
  return {
    id,
    active: true,
    identity: { id: identityId },
    authentication_methods: [{ method: 'code_recovery', aal: 'aal1' }],
  }
}

function createClient(fetchApi: typeof fetch = fetch): FrontendApi {
  return new FrontendApi(
    new Configuration({
      basePath: ORY,
      credentials: 'include',
      headers: { Accept: 'application/json' },
      fetchApi,
    })
  )
}

afterEach(() => server.resetHandlers())

describe('pinned Ory SDK runtime contract', () => {
  it('keeps session and identity IDs distinct and sends credentialed whoami', async () => {
    let credentialMode: RequestCredentials | undefined
    let acceptHeader: string | null = null
    server.use(
      http.get(`${ORY}/sessions/whoami`, ({ request }) => {
        credentialMode = request.credentials
        acceptHeader = request.headers.get('accept')
        return HttpResponse.json({
          id: 'synthetic-session-id',
          active: true,
          identity: { id: 'synthetic-identity-id', traits: { email: 'person@example.test' } },
          authentication_methods: [{ method: 'code' }],
        })
      })
    )

    const session = await createClient().toSession()

    expect(session.id).toBe('synthetic-session-id')
    expect(session.identity?.id).toBe('synthetic-identity-id')
    expect(session.id).not.toBe(session.identity?.id)
    expect(credentialMode).toBe('include')
    expect(acceptHeader).toBe('application/json')
  })

  it('serializes code recovery and password settings through the real frontend client', async () => {
    const bodies: unknown[] = []
    server.use(
      http.post(`${ORY}/self-service/recovery`, async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json({ id: 'synthetic-recovery-flow', type: 'browser' })
      }),
      http.post(`${ORY}/self-service/settings`, async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json({ id: 'synthetic-settings-flow', type: 'browser' })
      })
    )

    const client = createClient()
    const recovery = await client.updateRecoveryFlowRaw({
      flow: 'synthetic-recovery-flow',
      updateRecoveryFlowBody: { method: 'code', code: '123456' },
    })
    const settings = await client.updateSettingsFlowRaw({
      flow: 'synthetic-settings-flow',
      updateSettingsFlowBody: {
        method: 'password',
        password: 'Synthetic-password-for-sdk-test-1',
        csrf_token: 'synthetic-settings-csrf',
      },
    })

    expect(recovery.raw).toBeInstanceOf(Response)
    expect(settings.raw).toBeInstanceOf(Response)
    expect(bodies).toEqual([
      { method: 'code', code: '123456' },
      {
        method: 'password',
        password: 'Synthetic-password-for-sdk-test-1',
        csrf_token: 'synthetic-settings-csrf',
      },
    ])
  })

  it('creates a browser settings flow and converts observed flow models', async () => {
    server.use(
      http.get(`${ORY}/self-service/settings/browser`, () =>
        HttpResponse.json({
          id: 'synthetic-settings-flow',
          type: 'browser',
          ui: { action: `${ORY}/self-service/settings?flow=synthetic-settings-flow`, nodes: [] },
        })
      )
    )
    const flow = await createClient().createBrowserSettingsFlowRaw({})
    const recovery = RecoveryFlowFromJSON({
      id: 'synthetic-recovery-flow',
      type: 'browser',
      ui: { action: `${ORY}/self-service/recovery?flow=synthetic-recovery-flow`, nodes: [] },
    })
    const settings = SettingsFlowFromJSON({
      id: 'synthetic-settings-flow',
      type: 'browser',
      ui: { action: `${ORY}/self-service/settings?flow=synthetic-settings-flow`, nodes: [] },
    })

    expect(flow.raw).toBeInstanceOf(Response)
    expect(recovery.id).toBe('synthetic-recovery-flow')
    expect(settings.id).toBe('synthetic-settings-flow')
  })

  it('exposes response status and preserves transport failure type', async () => {
    server.use(
      http.get(`${ORY}/self-service/settings/flows`, () =>
        HttpResponse.json({ error: { id: 'session_inactive' } }, { status: 401 })
      )
    )
    const client = createClient()

    let responseFailure: unknown
    try {
      await client.getSettingsFlowRaw({ id: 'synthetic-settings-flow' })
    } catch (error) {
      responseFailure = error
    }
    expect(responseFailure).toBeInstanceOf(ResponseError)
    if (responseFailure instanceof ResponseError) {
      expect(responseFailure.response.status).toBe(401)
    }

    const offline = createClient(async () => {
      throw new TypeError('offline')
    })
    await expect(offline.toSession()).rejects.toBeInstanceOf(FetchError)
  })

  it('creates and completes a browser logout flow with its transient token', async () => {
    let completedToken: string | null = null
    server.use(
      http.get(`${ORY}/self-service/logout/browser`, () =>
        HttpResponse.json({ logout_token: 'synthetic-logout-token', logout_url: '/logout' })
      ),
      http.get(`${ORY}/self-service/logout`, ({ request }) => {
        completedToken = new URL(request.url).searchParams.get('token')
        return new HttpResponse(null, { status: 204 })
      })
    )

    const client = createClient()
    const flow = await client.createBrowserLogoutFlow()
    await client.updateLogoutFlow({ token: flow.logout_token })

    expect(flow.logout_url).toBe('/logout')
    expect(completedToken).toBe('synthetic-logout-token')
  })

  it('classifies safe activation errors and opaque transport failures', async () => {
    expect(activationSafeMessage(403)).toMatch(/invalid, expired or already used/)
    expect(activationSafeMessage(404)).toMatch(/invalid, expired or already used/)
    expect(activationSafeMessage(410)).toMatch(/invalid, expired or already used/)
    expect(activationSafeMessage(500)).toMatch(/could not verify this invitation/)
    expect(activationSafeMessage(401)).toMatch(/invitation session has ended/i)
    expect(activationSafeMessage(401)).not.toMatch(/connection/i)
    expect(oryResponseStatus(null)).toBeUndefined()
    expect(oryResponseStatus({ response: null })).toBeUndefined()
    expect(oryResponseStatus({ response: { status: '401' } })).toBeUndefined()
    expect(oryResponseStatus({ response: { status: 401 } })).toBe(401)
    expect(await oryResponseBody('failure')).toBeNull()
    expect(await oryResponseBody({ response: null })).toBeNull()
    expect(await oryResponseBody({ response: {} })).toBeNull()
    expect(await oryResponseBody({ response: { clone: 1 } })).toBeNull()
    expect(await oryResponseBody({ response: { clone: () => ({}) } })).toBeNull()
    expect(
      await oryResponseBody({ response: { clone: () => ({ json: async () => ({ safe: true }) }) } })
    ).toEqual({ safe: true })
    expect(
      await oryResponseBody({
        response: {
          clone: () => ({
            json: async () => {
              throw new Error('bad json')
            },
          }),
        },
      })
    ).toBeNull()
    expect(isOryTransportFailure(new TypeError('offline'))).toBe(true)
    expect(isOryTransportFailure({ name: 'FetchError' })).toBe(true)
    expect(isOryTransportFailure({ name: 'ResponseError' })).toBe(false)
  })

  it('keeps only active activation form inputs', () => {
    const form = document.createElement('form')
    const code = document.createElement('input')
    code.name = 'code'
    code.value = '123456'
    const hidden = document.createElement('input')
    hidden.type = 'hidden'
    hidden.name = 'csrf_token'
    const submit = document.createElement('input')
    submit.type = 'submit'
    submit.name = 'method'
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.name = 'remember'
    const disabled = document.createElement('input')
    disabled.name = 'ignored'
    disabled.disabled = true
    const unnamed = document.createElement('input')
    unnamed.value = 'ignored'
    const button = document.createElement('button')
    button.name = 'ignored-button'
    form.append(code, hidden, submit, checkbox, disabled, unnamed, button)

    expect(activationFormFields(form)).toEqual([{ name: 'code', value: '123456', disabled: false }])
  })

  it('binds recovery and cleanup to distinct session and identity ids', () => {
    const binding = bindOryActivationSession(session('session-a'), 'identity-1', 'org-a', 7)
    expect(isOryRecoverySession(session('session-a'), 'identity-1')).toBe(true)
    expect(isOryRecoverySession({ ...session(''), id: '' }, 'identity-1')).toBe(false)
    expect(isOryRecoverySession({ ...session('session-a'), active: false }, 'identity-1')).toBe(
      false
    )
    expect(
      isOryRecoverySession({ ...session('session-a'), authentication_methods: [] }, 'identity-1')
    ).toBe(false)
    expect(
      isOryRecoverySession({ ...session('session-a'), identity: undefined }, 'identity-1')
    ).toBe(false)
    expect(
      isOryRecoverySession(
        { ...session('session-a'), authentication_methods: [{ method: 'password' }] },
        'identity-1'
      )
    ).toBe(false)
    expect(isOryRecoverySession(session('session-a'), 'identity-other')).toBe(false)
    expect(bindOryActivationSession(session('session-a'), 'identity-other', null, 2)).toBeNull()
    expect(compareOryActivationSession(binding, session('session-a'))).toBe('match')
    expect(compareOryActivationSession(binding, session('session-b'))).toBe('replacement')
    expect(compareOryActivationSession(binding, session('session-b', 'identity-2'))).toBe(
      'replacement'
    )
    expect(compareOryActivationSession(null, session('session-a'))).toBe('missing-binding')
    expect(compareOryActivationSession(binding, null)).toBe('signed-out')
    expect(
      settingsFlowIdentity(
        SettingsFlowFromJSON({
          id: 'settings',
          type: 'browser',
          ui: { action: `${ORY}/settings`, nodes: [] },
        })
      )
    ).toBeNull()
    expect(
      settingsFlowIdentity(
        SettingsFlowFromJSON({
          id: 'settings',
          type: 'browser',
          identity: { id: '', traits: {} },
          ui: { action: `${ORY}/settings`, nodes: [] },
        })
      )
    ).toBeNull()
  })

  it('accepts only a same-origin settings continuation', () => {
    expect(
      recoveryRedirectFlowId(
        { redirect_browser_to: `${APP_ORIGIN}/settings?flow=next-1` },
        APP_ORIGIN
      )
    ).toBe('next-1')
    expect(
      recoveryRedirectFlowId(
        { redirect_browser_to: 'https://outside.example/settings?flow=next-1' },
        APP_ORIGIN
      )
    ).toBeNull()
    expect(
      recoveryRedirectFlowId({ redirect_browser_to: `${APP_ORIGIN}/login?flow=next-1` }, APP_ORIGIN)
    ).toBeNull()
    expect(recoveryRedirectFlowId({ redirect_browser_to: 'not a URL' }, APP_ORIGIN)).toBeNull()
  })
})
