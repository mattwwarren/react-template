// Its own module so the auth provider can verify a session without loading the activation and form
// code, or requiring the Ory SDK before an Ory call is made.
import type { FrontendApi } from '@ory/client-fetch'
import { getOryConfig } from './oryConfig'

export async function createUncachedOryClient(): Promise<FrontendApi> {
  const config = getOryConfig()
  const { FrontendApi: Client, Configuration } = await import('@ory/client-fetch')
  return new Client(
    new Configuration({
      basePath: config.sdkUrl,
      credentials: 'include',
      headers: { Accept: 'application/json' },
      fetchApi: (input, init) => fetch(input, { ...init, cache: 'no-store' }),
    })
  )
}
