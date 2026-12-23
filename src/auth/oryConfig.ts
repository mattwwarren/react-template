export interface OryConfig {
  sdkUrl: string
}

const SDK_URL_REQUIRED =
  'VITE_ORY_SDK_URL is required when Ory authentication is enabled. Set it to the public Kratos URL.'
const SDK_URL_INVALID =
  'VITE_ORY_SDK_URL must be an absolute HTTP(S) URL without credentials, query, or fragment.'

export function isLocalOryMode(): boolean {
  return (
    import.meta.env.VITE_AUTH_PROVIDER === 'ory' && import.meta.env.VITE_ORY_HOSTED_UI === 'false'
  )
}

export function getOryConfig(): OryConfig {
  const configuredUrl = import.meta.env.VITE_ORY_SDK_URL?.trim()
  if (!configuredUrl) throw new Error(SDK_URL_REQUIRED)

  let sdkUrl: URL
  try {
    sdkUrl = new URL(configuredUrl)
  } catch {
    throw new Error(SDK_URL_INVALID)
  }

  if (
    (sdkUrl.protocol !== 'http:' && sdkUrl.protocol !== 'https:') ||
    sdkUrl.username ||
    sdkUrl.password ||
    sdkUrl.search ||
    sdkUrl.hash
  ) {
    throw new Error(SDK_URL_INVALID)
  }

  return { sdkUrl: sdkUrl.toString().replace(/\/+$/, '') }
}
