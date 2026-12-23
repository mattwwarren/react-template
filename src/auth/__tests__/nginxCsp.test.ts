import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (file: string) => readFileSync(resolve(__dirname, '../../../docker', file), 'utf8')

describe('production CSP', () => {
  it('lets every response connect to the configured Ory origin', () => {
    const policies = read('nginx.conf')
      .split('\n')
      .filter((line) => line.includes('add_header Content-Security-Policy'))

    expect(policies.length).toBeGreaterThan(0)
    for (const policy of policies) {
      expect(policy).toContain(`connect-src 'self' \${ORY_SDK_ORIGIN};`)
    }
  })

  it('substitutes the Ory origin at container start', () => {
    expect(read('docker-entrypoint.sh')).toContain(`envsubst '\${API_URL} \${ORY_SDK_ORIGIN}'`)
  })
})
