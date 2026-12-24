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

function endpoint(origin: string, prefix: string, suffix: string): OryGatewayEndpoint {
  const pathname = `${prefix}/${suffix}` || `/${suffix}`
  const url = new URL(pathname, origin)
  return { href: url.href, origin: url.origin, pathname: url.pathname }
}

export function resolveOryGatewayUrls(
  configuredSdkUrl: string | undefined,
  frontendOrigin: string
): OryGatewayUrls {
  const value = configuredSdkUrl?.trim()
  if (!value) throw new Error('VITE_ORY_SDK_URL is required for the live Ory gateway scenario.')

  let frontend: URL
  let base: URL
  try {
    frontend = new URL(frontendOrigin)
    base = new URL(value, frontend)
  } catch {
    throw new Error('The frontend or Kratos SDK URL is invalid.')
  }
  if (
    frontend.protocol !== 'https:' ||
    frontend.username ||
    frontend.password ||
    frontend.search ||
    frontend.hash ||
    base.protocol !== 'https:' ||
    base.username ||
    base.password ||
    base.search ||
    base.hash
  ) {
    throw new Error(
      'The live frontend and Kratos SDK URLs must use trusted HTTPS URLs without credentials, query or fragment.'
    )
  }

  const prefix = base.pathname.replace(/\/+$/, '')
  const cleanBase = new URL(`${prefix || ''}/`, base.origin)
  const make = (path: string) => endpoint(cleanBase.origin, prefix, path)
  return {
    base: cleanBase.href.replace(/\/$/, ''),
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
