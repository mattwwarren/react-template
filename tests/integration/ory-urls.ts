import { OryConfigError, resolveOrySdkUrl } from '../../src/auth/oryConfig'

export interface OryGatewayEndpoint {
  href: string
  origin: string
  pathname: string
}

export interface OryGatewayUrls {
  base: string
  whoami: OryGatewayEndpoint
  logoutBrowser: OryGatewayEndpoint
  logoutComplete: OryGatewayEndpoint
  settingsFlowRead: OryGatewayEndpoint
  settingsBrowser: OryGatewayEndpoint
  settingsSubmit: OryGatewayEndpoint
  registrationBrowser: OryGatewayEndpoint
  registrationFlowRead: OryGatewayEndpoint
  registrationSubmit: OryGatewayEndpoint
}

function endpoint(base: string, path: string): OryGatewayEndpoint {
  const url = new URL(`${base}/${path}`)
  return { href: url.href, origin: url.origin, pathname: url.pathname }
}

/** The app's own reading of the SDK URL, plus what only a live gateway has to satisfy. */
export function resolveOryGatewayUrls(
  configuredSdkUrl: string | undefined,
  frontendOrigin: string
): OryGatewayUrls {
  const value = configuredSdkUrl?.trim()
  if (!value) throw new Error('VITE_ORY_SDK_URL is required for the live Ory gateway scenario.')

  let frontend: URL
  let base: string
  try {
    frontend = new URL(frontendOrigin)
    base = resolveOrySdkUrl(value, frontend.origin)
  } catch (failure) {
    if (failure instanceof OryConfigError) throw failure
    throw new Error('The frontend or Kratos SDK URL is invalid.')
  }
  if (
    frontend.protocol !== 'https:' ||
    frontend.username ||
    frontend.password ||
    frontend.search ||
    frontend.hash ||
    !base.startsWith('https:')
  ) {
    throw new Error(
      'The live frontend and Kratos SDK URLs must use trusted HTTPS URLs without credentials, query or fragment.'
    )
  }

  const make = (path: string) => endpoint(base, path)
  return {
    base,
    whoami: make('sessions/whoami'),
    logoutBrowser: make('self-service/logout/browser'),
    logoutComplete: make('self-service/logout'),
    settingsFlowRead: make('self-service/settings/flows'),
    settingsBrowser: make('self-service/settings/browser'),
    settingsSubmit: make('self-service/settings'),
    registrationBrowser: make('self-service/registration/browser'),
    registrationFlowRead: make('self-service/registration/flows'),
    registrationSubmit: make('self-service/registration'),
  }
}

export function matchesOryEndpoint(requestUrl: string | URL, target: OryGatewayEndpoint): boolean {
  try {
    const candidate = new URL(requestUrl)
    return candidate.origin === target.origin && candidate.pathname === target.pathname
  } catch {
    return false
  }
}

export function matchesOryRegistration(requestUrl: string | URL, urls: OryGatewayUrls): boolean {
  return [urls.registrationBrowser, urls.registrationFlowRead, urls.registrationSubmit].some(
    (target) => matchesOryEndpoint(requestUrl, target)
  )
}
