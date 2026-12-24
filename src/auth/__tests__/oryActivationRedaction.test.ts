import { describe, expect, it } from 'vitest'
import fixture from '@/mocks/fixtures/ory.json'
import { parseOryActivationFlow, projectOryActivationFlow } from '../oryActivation'

const SDK = 'https://kratos.example.test'

describe('activation message redaction', () => {
  it('leaves wording intact when the flow has no CSRF token and a method named "code"', () => {
    const flow = parseOryActivationFlow('recovery', structuredClone(fixture.recoveryCodeRejected))

    const projected = projectOryActivationFlow('recovery', flow, SDK)

    expect(projected.form.messages).toEqual(['The recovery code is invalid.'])
  })
})
