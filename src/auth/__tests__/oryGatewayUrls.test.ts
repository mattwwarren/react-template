import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { matchesOryEndpoint, resolveOryGatewayUrls } from '../../../tests/integration/ory-urls'
import { OryConfigError, resolveOrySdkUrl } from '../oryConfig'

const FRONTEND = 'https://frontend.example.test'

describe('Ory SDK and gateway endpoint URLs', () => {
  it('resolves root, nested and same-origin SDK bases without losing prefixes', () => {
    expect(resolveOrySdkUrl('https://kratos.example.test', FRONTEND)).toBe(
      'https://kratos.example.test'
    )
    expect(resolveOrySdkUrl('https://kratos.example.test/kratos/v1///', FRONTEND)).toBe(
      'https://kratos.example.test/kratos/v1'
    )
    expect(resolveOrySdkUrl('/.well-known/kratos/', FRONTEND)).toBe(
      'https://frontend.example.test/.well-known/kratos'
    )
  })

  it.each([
    undefined,
    'https://[',
    'ftp://kratos.example.test',
    'https://user:secret@kratos.example.test',
    'https://kratos.example.test/?tenant=one',
    'https://kratos.example.test/#fragment',
  ])('rejects an unsafe SDK URL: %s', (configured) => {
    expect(() => resolveOrySdkUrl(configured, FRONTEND)).toThrow(OryConfigError)
  })

  it('derives live endpoint paths from a trailing-slash Kratos prefix', () => {
    const root = resolveOryGatewayUrls('https://kratos.example.test/', FRONTEND)
    expect(root.whoami.href).toBe('https://kratos.example.test/sessions/whoami')

    const urls = resolveOryGatewayUrls('https://kratos.example.test/kratos/v1/', FRONTEND)
    expect(urls.base).toBe('https://kratos.example.test/kratos/v1')
    expect(urls.whoami.href).toBe('https://kratos.example.test/kratos/v1/sessions/whoami')
    expect(urls.logoutBrowser.pathname).toBe('/kratos/v1/self-service/logout/browser')
    expect(urls.settingsFlowRead.pathname).toBe('/kratos/v1/self-service/settings/flows')
    expect(urls.settingsBrowser.pathname).toBe('/kratos/v1/self-service/settings/browser')
    expect(urls.settingsSubmit.pathname).toBe('/kratos/v1/self-service/settings')
  })

  it('accepts exact registration creation, read and submission paths with query strings', () => {
    const urls = resolveOryGatewayUrls('/kratos/', FRONTEND)
    expect(urls.registrationBrowser.href).toBe(
      'https://frontend.example.test/kratos/self-service/registration/browser'
    )
    expect(
      matchesOryEndpoint(
        'https://frontend.example.test/kratos/self-service/registration/browser?return_to=%2F',
        urls.registrationBrowser
      )
    ).toBe(true)
    expect(
      matchesOryEndpoint(
        'https://frontend.example.test/kratos/self-service/registration/flows?id=flow-1',
        urls.registrationFlowRead
      )
    ).toBe(true)
    expect(
      matchesOryEndpoint(
        'https://frontend.example.test/kratos/self-service/registration?flow=flow-1',
        urls.registrationSubmit
      )
    ).toBe(true)
    expect(
      matchesOryEndpoint(
        'https://other.example.test/kratos/self-service/registration?flow=flow-1',
        urls.registrationSubmit
      )
    ).toBe(false)
    expect(
      matchesOryEndpoint(
        'https://frontend.example.test/kratos/self-service/registration-extra?flow=flow-1',
        urls.registrationSubmit
      )
    ).toBe(false)
  })

  it.each([
    [undefined, FRONTEND],
    ['https://[', FRONTEND],
    ['http://kratos.example.test', FRONTEND],
    ['https://user:secret@kratos.example.test', FRONTEND],
    ['https://kratos.example.test?tenant=one', FRONTEND],
    ['https://kratos.example.test/#fragment', FRONTEND],
    ['https://kratos.example.test', 'http://frontend.example.test'],
  ])('rejects an invalid live gateway URL: %s', (sdkUrl, frontend) => {
    expect(() => resolveOryGatewayUrls(sdkUrl, frontend)).toThrow()
  })

  it('keeps the live scenario free of the MSW mock prefix', () => {
    const files = [
      'tests/integration/ory-gateway.spec.ts',
      'tests/integration/ory-harness.ts',
      'tests/integration/ory-replacement.ts',
    ]
    for (const path of files) {
      const source = readFileSync(join(process.cwd(), path), 'utf8')
      expect(source, path).not.toContain('/api/__ory')
    }
  })
})
