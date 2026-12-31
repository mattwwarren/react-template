import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getOryConfig,
  isLocalOryMode,
  isLocalOryRegistrationEnabled,
  OryConfigError,
} from '../oryConfig'

function configured(url: string): string {
  vi.stubEnv('VITE_ORY_SDK_URL', url)
  return getOryConfig().sdkUrl
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('getOryConfig', () => {
  it('normalizes an absolute URL and keeps its path prefix', () => {
    expect(configured(' https://kratos.example.test/identity/ ')).toBe(
      'https://kratos.example.test/identity'
    )
  })

  it.each(['/.ory', '/.ory/'])('resolves the relative URL %s against the app origin', (url) => {
    expect(configured(url)).toBe(`${window.location.origin}/.ory`)
  })

  it.each([
    '',
    'ftp://kratos.example.test',
    'https://user:secret@kratos.example.test',
    'https://kratos.example.test?tenant=1',
    'https://kratos.example.test#part',
    'http://[',
  ])('rejects %s with a typed error', (url) => {
    expect(() => configured(url)).toThrow(OryConfigError)
  })

  it('selects local screens only for Ory with the hosted UI explicitly off', () => {
    vi.stubEnv('VITE_AUTH_PROVIDER', 'ory')
    vi.stubEnv('VITE_ORY_HOSTED_UI', 'False')
    expect(isLocalOryMode()).toBe(false)
    vi.stubEnv('VITE_ORY_HOSTED_UI', 'false')
    expect(isLocalOryMode()).toBe(true)
    vi.stubEnv('VITE_AUTH_PROVIDER', 'mock')
    expect(isLocalOryMode()).toBe(false)
  })

  it('enables public registration only for local Ory with the exact opt-in value', () => {
    vi.stubEnv('VITE_AUTH_PROVIDER', 'ory')
    vi.stubEnv('VITE_ORY_HOSTED_UI', 'false')
    vi.stubEnv('VITE_ORY_REGISTRATION_ENABLED', '')
    expect(isLocalOryRegistrationEnabled()).toBe(false)
    vi.stubEnv('VITE_ORY_REGISTRATION_ENABLED', 'True')
    expect(isLocalOryRegistrationEnabled()).toBe(false)
    vi.stubEnv('VITE_ORY_REGISTRATION_ENABLED', 'true')
    expect(isLocalOryRegistrationEnabled()).toBe(true)
    vi.stubEnv('VITE_ORY_HOSTED_UI', 'true')
    expect(isLocalOryRegistrationEnabled()).toBe(false)
    vi.stubEnv('VITE_ORY_HOSTED_UI', 'false')
    vi.stubEnv('VITE_AUTH_PROVIDER', 'keycloak')
    expect(isLocalOryRegistrationEnabled()).toBe(false)
  })
})
