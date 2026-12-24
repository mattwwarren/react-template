import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { type Browser, expect, type Page } from '@playwright/test'

export type OrganizationAlias = 'org-a' | 'org-b' | 'nonmember'

export interface GatewayCredentials {
  email: string
  password: string
}

export interface GatewayHandoff {
  entryUrl: string
  recoveryCode?: string
}

export interface GatewayCodeHandoff extends GatewayHandoff {
  recoveryCode: string
}

export interface GatewayFixtures {
  codeHandoff: GatewayCodeHandoff
  linkHandoff: GatewayHandoff
  replacementHandoff: GatewayCodeHandoff
  replayHandoff: GatewayCodeHandoff
  invitee: GatewayCredentials
  linkInvitee: GatewayCredentials
  disabledIdentity: GatewayCredentials
  serviceDeniedIdentity: GatewayCredentials
  identityAliases: { invitee: string; linkInvitee: string; serviceDenied: string; disabled: string }
  organizations: Record<OrganizationAlias, { id: string; name: string }>
  probes: { service: string; tenant: string; event: string }
  serviceAlias: string
}

export interface RuntimeProvenance {
  pinned: {
    frontendSourceRevision: string
    frontendArtifactIdentity: string
    sdkVersion: string
    lockIntegrity: string
    backendSourceRevision: string
    backendImageDigest: string
    policySourceRevision: string
    policyImageDigest: string
    kratosImageDigest: string
    oathkeeperImageDigest: string
  }
  observed: RuntimeProvenance['pinned'] & {
    kratosVersion: string
    oathkeeperVersion: string
  }
}

export interface GatewayEvent {
  sequence: number
  serviceAlias: string
  organizationAlias: OrganizationAlias | 'none'
  connectionAlias: string
  replicaAlias: string
  httpStatus: number | null
  upgradeStatus: number | null
  namespaceOutcome: 'admitted' | 'denied' | 'not_attempted'
  policyDecisionClass: 'allow' | 'signed_out' | 'service_denied' | 'tenant_denied'
  eventDelivery: 'delivered' | 'not_delivered' | 'not_applicable'
  admittedOrganizationId: string | null
}

export interface PolicyCommit {
  revision: string
  effectiveCommitTime: number
  timeline: 'monotonic' | 'verified_common_timebase'
  uncertaintyMilliseconds: number
}

export interface DisconnectEvidence {
  revision: string
  timeline: PolicyCommit['timeline']
  start: number
  stop: number
  elapsedMilliseconds: number
  uncertaintyMilliseconds: number
  serverInitiated: boolean
  roomRemovalCorrelated: boolean
  connectionTerminationCorrelated: boolean
}

export interface OryGatewayRun {
  readonly correlationId: string
  provision(): Promise<GatewayFixtures>
  readRuntimeProvenance(): Promise<RuntimeProvenance>
  readEvents(afterSequence?: number): Promise<GatewayEvent[]>
  commitServiceDenial(input: { subjectAlias: string; serviceAlias: string }): Promise<PolicyCommit>
  waitForDisconnect(input: {
    revision: string
    timeoutMilliseconds: number
  }): Promise<DisconnectEvidence>
  observeDeniedInterval(input: {
    revision: string
    durationMilliseconds: number
  }): Promise<GatewayEvent[]>
  restoreService(input: { subjectAlias: string; serviceAlias: string }): Promise<PolicyCommit>
  cleanup(): Promise<void>
}

export interface BrowserEvidence {
  webSockets: number
  namespaceDisconnects: number
  serverCloses: number
  registrationRequests: number
  headerOrganizationIds: string[]
  socketOrganizationIds: string[]
}

export interface ActivationOperations {
  settingsWrites: number
  logoutFlowCreates: number
  logoutCompletions: number
}

export function observeBrowser(page: Page): BrowserEvidence {
  const evidence: BrowserEvidence = {
    webSockets: 0,
    namespaceDisconnects: 0,
    serverCloses: 0,
    registrationRequests: 0,
    headerOrganizationIds: [],
    socketOrganizationIds: [],
  }
  page.on('request', (request) => {
    const pathname = new URL(request.url()).pathname
    if (!pathname.startsWith('/api/')) return
    if (pathname.includes('/self-service/registration')) evidence.registrationRequests += 1
    const organizationId = request.headers()['x-selected-org']
    if (organizationId) evidence.headerOrganizationIds.push(organizationId)
  })
  page.on('websocket', (socket) => {
    evidence.webSockets += 1
    socket.on('framereceived', (frame) => {
      if (typeof frame.payload !== 'string') return
      const value = frame.payload
      if (value === '41' || value.startsWith('41/')) evidence.namespaceDisconnects += 1
      const objectStart = value.indexOf('{')
      if (objectStart < 0) return
      try {
        const payload = JSON.parse(value.slice(objectStart)) as { org_id?: unknown }
        if (typeof payload.org_id === 'string') evidence.socketOrganizationIds.push(payload.org_id)
      } catch {
        // Socket.IO frames are inspected only in memory; non-JSON packets have no org evidence.
      }
    })
    socket.on('close', () => {
      evidence.serverCloses += 1
    })
  })
  return evidence
}

export function observeActivationOperations(page: Page): ActivationOperations {
  const operations: ActivationOperations = {
    settingsWrites: 0,
    logoutFlowCreates: 0,
    logoutCompletions: 0,
  }
  page.on('request', (request) => {
    const pathname = new URL(request.url()).pathname
    if (pathname.endsWith('/self-service/settings') && request.method() === 'POST') {
      operations.settingsWrites += 1
    }
    if (pathname.endsWith('/self-service/logout/browser')) operations.logoutFlowCreates += 1
    if (pathname.endsWith('/self-service/logout') && request.method() === 'GET') {
      operations.logoutCompletions += 1
    }
  })
  return operations
}

export async function createPage(
  browser: Browser,
  frontendOrigin: string
): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext({ baseURL: frontendOrigin })
  const page = await context.newPage()
  return { page, close: () => context.close() }
}
export async function submitLogin(page: Page, credentials: GatewayCredentials): Promise<void> {
  await page.goto('/login')
  await page.getByLabel(/e[-\s]?mail/i).fill(credentials.email)
  await page.getByLabel(/password/i).fill(credentials.password)
  await page.getByRole('button', { name: /^sign in$/i }).click()
}

export async function openPrivateHandoff(page: Page, entryUrl: string): Promise<void> {
  try {
    await page.goto(entryUrl)
  } catch {
    throw new Error('The operator-issued invitation could not be opened.')
  }
}
export async function completeActivation(
  page: Page,
  handoff: GatewayFixtures['codeHandoff'] | GatewayFixtures['linkHandoff'],
  password: string
): Promise<void> {
  await openPrivateHandoff(page, handoff.entryUrl)
  if (handoff.recoveryCode !== undefined) {
    await page.getByLabel(/recovery code/i).fill(handoff.recoveryCode)
    await page.getByRole('button', { name: /continue/i }).click()
  }
  await page.getByLabel(/^password$/i).fill(password)
  await page.getByRole('button', { name: /set password/i }).click()
  await expect(page.getByRole('heading', { name: /sign in/i })).toBeVisible()
  await expect(page.getByLabel(/e[-\s]?mail/i)).toBeVisible()
}
export async function selectOrganization(
  page: Page,
  organization: GatewayFixtures['organizations'][OrganizationAlias]
): Promise<void> {
  const selected = await page.evaluate(() => localStorage.getItem('selectedOrganizationId'))
  if (selected === organization.id) return
  const trigger = page.getByRole('banner').getByRole('button').first()
  await expect(trigger).toBeVisible()
  await trigger.click()
  await page.getByRole('menuitem', { name: organization.name, exact: true }).click()
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('selectedOrganizationId')))
    .toBe(organization.id)
  await expect(page.getByRole('heading', { name: /dashboard/i })).toBeVisible()
}

export interface OryGatewayHarnessV1 {
  contractVersion: 1
  trustedFrontendOrigins: string[]
  createRun(input: { frontendUrl: string; correlationId: string }): Promise<OryGatewayRun>
}

export interface RedactedTransportEvidence {
  sequence: number
  serviceAlias: string
  organizationAlias: OrganizationAlias | 'none'
  connectionAlias: string
  replicaAlias: string
  httpStatus: number | null
  upgradeStatus: number | null
  namespaceOutcome: GatewayEvent['namespaceOutcome']
  policyDecisionClass: GatewayEvent['policyDecisionClass']
  eventDelivery: GatewayEvent['eventDelivery']
  organizationEqualities: {
    selectedToHeader: boolean
    selectedToSocketAuth: boolean
    selectedToAdmitted: boolean
  }
}

export function gatewayFrontendUrl(env: NodeJS.ProcessEnv = process.env): URL {
  if (env.ORY_GATEWAY !== '1') {
    throw new Error('Set ORY_GATEWAY=1 to select the live Ory gateway scenario.')
  }
  if (!env.FRONTEND_URL)
    throw new Error('FRONTEND_URL is required for the selected Ory gateway scenario.')
  let frontend: URL
  try {
    frontend = new URL(env.FRONTEND_URL)
  } catch {
    throw new Error('FRONTEND_URL must be an absolute trusted HTTPS origin.')
  }
  if (
    frontend.protocol !== 'https:' ||
    frontend.username ||
    frontend.password ||
    frontend.pathname !== '/' ||
    frontend.search ||
    frontend.hash
  ) {
    throw new Error(
      'FRONTEND_URL must be an absolute trusted HTTPS origin without credentials, path, query or fragment.'
    )
  }
  return frontend
}

export async function loadOryGatewayHarness(
  frontendUrl: URL,
  env: NodeJS.ProcessEnv = process.env
): Promise<OryGatewayRun> {
  const modulePath = env.ORY_GATEWAY_HARNESS_MODULE
  if (!modulePath || !path.isAbsolute(modulePath)) {
    throw new Error(
      'ORY_GATEWAY_HARNESS_MODULE must name the companion Node-only harness module by absolute path.'
    )
  }
  const imported: unknown = await import(pathToFileURL(modulePath).href)
  if (!isRecord(imported) || !isRecord(imported.default)) {
    throw new Error('The companion harness must export a default OryGatewayHarnessV1 object.')
  }
  const harness = imported.default as Partial<OryGatewayHarnessV1>
  if (
    harness.contractVersion !== 1 ||
    !Array.isArray(harness.trustedFrontendOrigins) ||
    typeof harness.createRun !== 'function'
  ) {
    throw new Error('The companion module does not implement OryGatewayHarnessV1.')
  }
  if (!harness.trustedFrontendOrigins.includes(frontendUrl.origin)) {
    throw new Error('FRONTEND_URL origin is not in the companion harness trusted-origin set.')
  }
  const correlationId = randomUUID()
  const run = await harness.createRun({ frontendUrl: frontendUrl.toString(), correlationId })
  if (!run || run.correlationId !== correlationId) {
    throw new Error('The companion harness did not bind the run to its supplied correlation ID.')
  }
  return run
}

export function verifyRuntimeProvenance(value: RuntimeProvenance): void {
  const fields = Object.keys(value.pinned) as Array<keyof RuntimeProvenance['pinned']>
  for (const field of fields) {
    if (!value.pinned[field] || value.observed[field] !== value.pinned[field]) {
      throw new Error(`Runtime provenance is missing or mismatched for ${field}.`)
    }
  }
  if (value.observed.sdkVersion !== '1.22.66') {
    throw new Error('The served frontend does not report the pinned Ory SDK version.')
  }
  if (
    value.observed.kratosVersion.replace(/^v/, '') !== '26.2.0' ||
    value.observed.oathkeeperVersion.replace(/^v/, '') !== '26.2.0'
  ) {
    throw new Error('The running Kratos and Oathkeeper binaries must report OSS v26.2.0.')
  }
  for (const name of [
    'frontendSourceRevision',
    'backendSourceRevision',
    'policySourceRevision',
  ] as const) {
    if (!/^(?:[\da-f]{40}|[\da-f]{64})$/i.test(value.observed[name])) {
      throw new Error(`Runtime provenance has an invalid ${name}.`)
    }
  }
  for (const name of [
    'frontendArtifactIdentity',
    'backendImageDigest',
    'policyImageDigest',
    'kratosImageDigest',
    'oathkeeperImageDigest',
  ] as const) {
    if (!/^sha256:[\da-f]{64}$/i.test(value.observed[name])) {
      throw new Error(`Runtime provenance has an invalid ${name}.`)
    }
  }
  if (!/^sha512-[A-Za-z0-9+/]+={0,2}$/.test(value.observed.lockIntegrity)) {
    throw new Error('Runtime provenance does not contain the served SDK lock integrity.')
  }
}

export function redactTransportEvidence(
  event: GatewayEvent,
  browser: {
    selectedOrganizationId: string | null
    headerOrganizationId: string | null
    socketOrganizationId: string | null
  }
): RedactedTransportEvidence {
  const selected = browser.selectedOrganizationId
  return {
    sequence: event.sequence,
    serviceAlias: event.serviceAlias,
    organizationAlias: event.organizationAlias,
    connectionAlias: event.connectionAlias,
    replicaAlias: event.replicaAlias,
    httpStatus: event.httpStatus,
    upgradeStatus: event.upgradeStatus,
    namespaceOutcome: event.namespaceOutcome,
    policyDecisionClass: event.policyDecisionClass,
    eventDelivery: event.eventDelivery,
    organizationEqualities: {
      selectedToHeader: selected !== null && browser.headerOrganizationId === selected,
      selectedToSocketAuth: selected !== null && browser.socketOrganizationId === selected,
      selectedToAdmitted: selected !== null && event.admittedOrganizationId === selected,
    },
  }
}

export function assertRedactedReport(report: unknown): void {
  const serialized = JSON.stringify(report)
  if (/\b[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\b/i.test(serialized)) {
    throw new Error('Gateway evidence report contains a UUID.')
  }
  if (
    /(?:cookie|session[_ -]?id|recovery[_ -]?(?:code|token)|password|raw[_ -]?frame|request[_ -]?body)/i.test(
      serialized
    )
  ) {
    throw new Error('Gateway evidence report contains a prohibited field name.')
  }
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
