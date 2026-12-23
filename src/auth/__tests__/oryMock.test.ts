import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiUrl } from '@/mocks/handlers/utils'

beforeEach(() => {
  vi.stubEnv('VITE_ORY_SDK_URL', 'http://localhost:3000/api/__ory')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

async function submit(mode: 'login' | 'registration', email: string, password: string) {
  const created = await fetch(apiUrl(`/__ory/self-service/${mode}/browser`))
  const flow = (await created.json()) as {
    ui: { nodes: Array<{ attributes: { name: string; value?: string } }> }
  }
  const csrf = flow.ui.nodes.find((node) => node.attributes.name === 'csrf_token')
  const identity = mode === 'login' ? { identifier: email } : { traits: { email } }
  const response = await fetch(apiUrl(`/__ory/self-service/${mode}`), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ csrf_token: csrf?.attributes.value, password, ...identity }),
  })
  return response.status
}

describe('Ory development mock', () => {
  it.each(['login', 'registration'] as const)('accepts the first correct %s', async (mode) => {
    expect(await submit(mode, 'person@example.test', 'any-password')).toBe(200)
  })

  it('rejects only the synthetic wrong password and the taken email', async () => {
    expect(await submit('login', 'person@example.test', 'wrong-password')).toBe(400)
    expect(await submit('registration', 'taken@example.test', 'any-password')).toBe(400)
  })
})
