import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, HttpResponse, http } from 'msw'
import { io } from 'socket.io-client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/App'
import { recheckOrySession, resetOryAuth } from '@/auth/providers/ory'
import { getSelectedOrganization, setSelectedOrganization } from '@/lib/organization'
import fixture from '@/mocks/fixtures/ory.json'
import { getOryMockCounts, queueOrySessionIds } from '@/mocks/handlers/ory'
import {
  cleanupOry,
  FIRST_RENDER,
  LOGOUT_UPDATE,
  renderOryActivation,
  SDK_URL,
  SETTINGS_FLOW,
  SETTINGS_UPDATE,
  stubOryEnv,
  WHOAMI,
} from '@/test/ory'
import {
  ACTIVATION_PASSWORD,
  RECOVERY_ID,
  redeemCode,
  SETTINGS_ID,
  setPassword,
} from '@/test/oryActivation'
import { server } from '@/test/setup'

vi.mock('socket.io-client', () => ({
  io: vi.fn(() => ({ on: vi.fn(), off: vi.fn(), emit: vi.fn(), disconnect: vi.fn() })),
}))

const SIGNED_IN = /password set\. sign in with your new password\./i

beforeEach(stubOryEnv)

afterEach(() => {
  cleanupOry()
  sessionStorage.clear()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
})

async function reachPassword() {
  const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
  await redeemCode(view.user)
  return view
}

/** Answers the session read numbered `from` and later with `answer`; earlier ones pass through. */
function whoamiFrom(from: number, answer: () => Response) {
  let reads = 0
  server.use(
    http.get(WHOAMI, () => {
      reads += 1
      return reads >= from ? answer() : undefined
    })
  )
}

function settingsFlow(source: typeof fixture.settings | typeof fixture.settingsSuccess) {
  const flow = structuredClone(source)
  flow.ui.action = `${SDK_URL}/self-service/settings?flow=${flow.id}`
  return flow
}

describe('Ory invite activation session binding', () => {
  it('opens no application socket on the temporary recovery session', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
    window.history.pushState(null, '', `/recovery?flow=${RECOVERY_ID}`)
    const redeeming = render(<App />)
    await screen.findByLabelText(/recovery code/i, {}, FIRST_RENDER)
    await redeemCode(userEvent.setup())
    redeeming.unmount()
    // A full load of /settings on the recovery session, as after a reload: the app is signed in.
    resetOryAuth()
    window.history.pushState(null, '', `/settings?flow=${SETTINGS_ID}`)
    render(<App />)
    await screen.findByLabelText(/^password$/i, {}, FIRST_RENDER)
    await act(async () => {
      await expect(recheckOrySession()).resolves.toMatchObject({ status: 'authenticated' })
    })

    expect(io).not.toHaveBeenCalled()
  })

  it('writes nothing when the session was replaced before the password write', async () => {
    setSelectedOrganization('org-original')
    const view = await reachPassword()
    queueOrySessionIds(['synthetic-replacement-session-222'])

    await setPassword(view.user)

    expect(await screen.findByRole('alert')).toHaveTextContent(/sign-in changed during activation/i)
    expect(screen.getByRole('heading', { name: 'Set your password' })).toBeInTheDocument()
    expect(getSelectedOrganization()).toBe('org-original')
    expect(getOryMockCounts()).toMatchObject({ passwordSubmissions: 0, logoutFlowCreations: 0 })
  })

  it('keeps an organization selected while cleanup was running', async () => {
    setSelectedOrganization('org-original')
    const view = await reachPassword()
    server.use(
      http.post(LOGOUT_UPDATE, () => undefined),
      http.get(`${SDK_URL}/self-service/logout`, () => {
        setSelectedOrganization('org-newer')
        return undefined
      })
    )

    await setPassword(view.user)

    expect(await screen.findByText(SIGNED_IN)).toBeInTheDocument()
    expect(getSelectedOrganization()).toBe('org-newer')
  })

  it('signs out nobody when the cleanup session read fails', async () => {
    const view = await reachPassword()
    whoamiFrom(2, () => new HttpResponse(null, { status: 500 }))

    await setPassword(view.user)

    expect(await screen.findByRole('button', { name: /retry cleanup/i })).toBeInTheDocument()
    expect(getOryMockCounts()).toMatchObject({ passwordSubmissions: 1, logoutFlowCreations: 0 })
  })

  it('goes to sign-in without a logout when already signed out', async () => {
    const view = await reachPassword()
    whoamiFrom(2, () => new HttpResponse(null, { status: 401 }))

    await setPassword(view.user)

    expect(await screen.findByText(SIGNED_IN)).toBeInTheDocument()
    expect(getOryMockCounts().logoutFlowCreations).toBe(0)
  })

  it('leaves a different identity signed in', async () => {
    setSelectedOrganization('org-original')
    const view = await reachPassword()
    whoamiFrom(2, () =>
      HttpResponse.json({
        id: 'synthetic-other-session',
        active: true,
        identity: { id: 'synthetic-other-identity', traits: {} },
        authentication_methods: [{ method: 'code_recovery' }],
      })
    )

    await setPassword(view.user)

    expect(await screen.findByRole('alert')).toHaveTextContent(/sign-in changed during activation/i)
    expect(getSelectedOrganization()).toBe('org-original')
    expect(getOryMockCounts().logoutFlowCreations).toBe(0)
  })

  it('accepts a corrected password after a rejected one', async () => {
    const view = await reachPassword()
    await setPassword(view.user, 'synthetic-rejected-password')
    expect(await screen.findByRole('alert')).toHaveTextContent(/stronger password/i)

    await setPassword(view.user)

    expect(await screen.findByText(SIGNED_IN)).toBeInTheDocument()
  })

  it.each([
    ['saved', fixture.settingsSuccess, SIGNED_IN],
    ['not saved', fixture.settings, /could not confirm whether the password changed/i],
  ] as const)(
    'reports a password %s after a lost write by reading the flow',
    async (_outcome, source, message) => {
      let writes = 0
      const view = await reachPassword()
      server.use(
        http.post(SETTINGS_UPDATE, () => {
          writes += 1
          return HttpResponse.error()
        }),
        http.get(SETTINGS_FLOW, () => HttpResponse.json(settingsFlow(source)))
      )

      await setPassword(view.user)

      expect(await screen.findByText(message)).toBeInTheDocument()
      expect(writes).toBe(1)
    }
  )

  it('writes once for a double click', async () => {
    let writes = 0
    const view = await reachPassword()
    server.use(
      http.post(SETTINGS_UPDATE, async () => {
        writes += 1
        await delay(30)
        return undefined
      })
    )
    await view.user.type(screen.getByLabelText(/^password$/i), ACTIVATION_PASSWORD)

    await view.user.dblClick(screen.getByRole('button', { name: /set password/i }))

    expect(await screen.findByText(SIGNED_IN)).toBeInTheDocument()
    expect(writes).toBe(1)
  })

  it('reads no session for a settings flow that arrives after the screen left', async () => {
    let reads = 0
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let requested = false
    server.use(
      http.get(SETTINGS_FLOW, async () => {
        requested = true
        await held
        return HttpResponse.json(settingsFlow(fixture.settings))
      }),
      http.get(WHOAMI, () => {
        reads += 1
        return new HttpResponse(null, { status: 401 })
      })
    )
    const view = renderOryActivation(`/settings?flow=${SETTINGS_ID}`)
    await waitFor(() => expect(requested).toBe(true))
    // The auth provider's own check runs on mount and is not the screen's.
    await waitFor(() => expect(reads).toBe(1))

    view.unmount()
    release()
    await act(async () => new Promise((resolve) => setTimeout(resolve, 40)))

    expect(reads).toBe(1)
  })
})
