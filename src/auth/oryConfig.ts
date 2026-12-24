export interface OryConfig {
  sdkUrl: string
}

const SDK_URL_REQUIRED =
  'VITE_ORY_SDK_URL is required when Ory authentication is enabled. Set it to the public Kratos URL.'
const SDK_URL_INVALID =
  'VITE_ORY_SDK_URL must be an HTTP(S) URL or a path, without credentials, query, or fragment.'

/** Carries a message that is safe and useful to show on screen. */
export class OryConfigError extends Error {}

export function isLocalOryMode(): boolean {
  return (
    import.meta.env.VITE_AUTH_PROVIDER === 'ory' && import.meta.env.VITE_ORY_HOSTED_UI === 'false'
  )
}

export function isLocalOryRegistrationEnabled(): boolean {
  return isLocalOryMode() && import.meta.env.VITE_ORY_REGISTRATION_ENABLED === 'true'
}

export function resolveOrySdkUrl(
  configuredUrl: string | undefined,
  frontendOrigin: string
): string {
  const value = configuredUrl?.trim()
  if (!value) throw new OryConfigError(SDK_URL_REQUIRED)
  let sdkUrl: URL
  try {
    // A relative value such as `/.ory` addresses a same-origin proxy.
    sdkUrl = new URL(value, frontendOrigin)
  } catch {
    throw new OryConfigError(SDK_URL_INVALID)
  }

  if (
    (sdkUrl.protocol !== 'http:' && sdkUrl.protocol !== 'https:') ||
    sdkUrl.username ||
    sdkUrl.password ||
    sdkUrl.search ||
    sdkUrl.hash
  ) {
    throw new OryConfigError(SDK_URL_INVALID)
  }

  return sdkUrl.toString().replace(/\/+$/, '')
}

export function getOryConfig(): OryConfig {
  return {
    sdkUrl: resolveOrySdkUrl(import.meta.env.VITE_ORY_SDK_URL, window.location.origin),
  }
}
