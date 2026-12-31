import { onlineManager } from '@tanstack/react-query'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fixture from '@/mocks/fixtures/ory.json'
import { getOryMockCounts, omitOrySettingsCsrf } from '@/mocks/handlers/ory'
import {
  cleanupOry,
  RECOVERY_FLOW,
  RECOVERY_UPDATE,
  renderOryActivation,
  stubOryEnv,
} from '@/test/ory'
import { RECOVERY_CODE, RECOVERY_ID, submitCode } from '@/test/oryActivation'
import { server } from '@/test/setup'

const INVITATION_GUIDANCE =
  'We could not verify this invitation. Ask the operator for a new invitation.'
const FIELD_GUIDANCE = 'Enter the recovery code from your invitation.'

beforeEach(stubOryEnv)

afterEach(() => {
  onlineManager.setOnline(true)
  cleanupOry()
  sessionStorage.clear()
})

async function enterAndCorrectCode(view: ReturnType<typeof renderOryActivation>) {
  const code = await screen.findByLabelText(/recovery code/i)
  await view.user.type(code, '      ')
  const form = code.closest('form')
  if (!(form instanceof HTMLFormElement)) throw new Error('Recovery form is missing.')

  screen.getByRole('button', { name: /continue/i }).focus()
  act(() => fireEvent.submit(form))

  await waitFor(() => expect(code).toHaveAttribute('aria-invalid', 'true'))
  expect(code).toHaveAccessibleDescription(FIELD_GUIDANCE)
  await waitFor(() => expect(code).toHaveFocus())

  await view.user.clear(code)
  await view.user.type(code, RECOVERY_CODE)
  return code
}

function expectNoTechnicalDetails(alert: HTMLElement) {
  expect(alert.textContent).not.toMatch(/Ory|https?:\/\/|CSRF token/i)
}

function expectSafeInvitationGuidance(alert: HTMLElement) {
  expect(alert).toHaveTextContent(INVITATION_GUIDANCE)
  expectNoTechnicalDetails(alert)
}

describe('Ory invite activation feedback', () => {
  it('replaces a local code error with offline form feedback without sending a request', async () => {
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
    const code = await enterAndCorrectCode(view)
    onlineManager.setOnline(false)

    await view.user.click(screen.getByRole('button', { name: /continue/i }))

    const alerts = screen.getAllByRole('alert')
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toHaveTextContent(
      'Your device is offline. Reconnect and try again. Nothing was sent.'
    )
    expect(alerts[0]).toHaveFocus()
    expect(alerts[0]).not.toHaveTextContent(FIELD_GUIDANCE)
    expect(code).toHaveAttribute('aria-invalid', 'false')
    expect(code).not.toHaveAttribute('aria-describedby')
    expect(code).toHaveValue(RECOVERY_CODE)
    expect(getOryMockCounts().recoverySubmissions).toBe(0)
  })

  it('replaces a local code error with a single recovery form error after a 500', async () => {
    let posts = 0
    server.use(
      http.post(RECOVERY_UPDATE, () => {
        posts += 1
        return new HttpResponse(null, { status: 500 })
      })
    )
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
    const code = await enterAndCorrectCode(view)

    await view.user.click(screen.getByRole('button', { name: /continue/i }))

    const alerts = await waitFor(() => {
      const current = screen.getAllByRole('alert')
      expect(current).toHaveLength(1)
      expect(current[0]).toHaveFocus()
      return current
    })
    expect(alerts[0]).toHaveTextContent('We could not verify this invitation.')
    expect(alerts[0]).not.toHaveTextContent(FIELD_GUIDANCE)
    expect(code).toHaveAttribute('aria-invalid', 'false')
    expect(code).not.toHaveAttribute('aria-describedby')
    expect(code).toHaveValue(RECOVERY_CODE)
    expect(posts).toBe(1)
  })

  it('gives safe terminal guidance for malformed recovery data', async () => {
    const malformed = {
      ...structuredClone(fixture.recoveryCode),
      ui: { ...structuredClone(fixture.recoveryCode.ui), nodes: null },
    }
    server.use(http.get(RECOVERY_FLOW, () => HttpResponse.json(malformed)))
    renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)

    const alert = await screen.findByRole('alert')

    expectSafeInvitationGuidance(alert)
    expect(screen.queryByLabelText(/recovery code/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument()
    expect(getOryMockCounts().recoverySubmissions).toBe(0)
    expect(await screen.findByRole('link', { name: 'Return to sign in' })).toBeInTheDocument()
  })

  it('gives safe guidance when a trusted settings flow is missing its CSRF node', async () => {
    omitOrySettingsCsrf()
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
    await submitCode(view.user)

    const alert = await screen.findByRole('alert')

    expectSafeInvitationGuidance(alert)
    expect(screen.queryByLabelText(/^password$/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument()
    expect(getOryMockCounts().passwordSubmissions).toBe(0)
    expect(
      await screen.findByRole('button', { name: 'Sign out and go to sign in' })
    ).toBeInTheDocument()
  })

  it('gives safe feedback for an invalid recovery POST response without resubmitting', async () => {
    const malformed = {
      ...structuredClone(fixture.recoveryCode),
      ui: { ...structuredClone(fixture.recoveryCode.ui), nodes: null },
    }
    let posts = 0
    server.use(
      http.post(RECOVERY_UPDATE, () => {
        posts += 1
        return HttpResponse.json(malformed)
      })
    )
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
    const code = await screen.findByLabelText(/recovery code/i)
    await submitCode(view.user)

    const alert = await screen.findByRole('alert')

    expectSafeInvitationGuidance(alert)
    expect(alert).toHaveFocus()
    expect(code).toHaveValue(RECOVERY_CODE)
    expect(code).toHaveAttribute('aria-invalid', 'false')
    expect(posts).toBe(1)
  })

  it('gives safe feedback when a returned recovery flow fails action projection', async () => {
    const returnedFlow = structuredClone(fixture.recoveryCode)
    returnedFlow.ui.action = `https://attacker.example/self-service/recovery?flow=${returnedFlow.id}`
    let posts = 0
    server.use(
      http.post(RECOVERY_UPDATE, () => {
        posts += 1
        return HttpResponse.json(returnedFlow)
      })
    )
    const view = renderOryActivation(`/recovery?flow=${RECOVERY_ID}`)
    const code = await screen.findByLabelText(/recovery code/i)
    await submitCode(view.user)

    const alert = await screen.findByRole('alert')

    expectSafeInvitationGuidance(alert)
    expect(alert).toHaveFocus()
    expect(code).toHaveValue(RECOVERY_CODE)
    expect(code).toHaveAttribute('aria-invalid', 'false')
    expect(posts).toBe(1)
  })
})
