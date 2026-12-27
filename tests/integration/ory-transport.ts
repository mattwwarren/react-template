import { expect, type Page } from '@playwright/test'
import {
  type GatewayEvent,
  type GatewayFixtures,
  type OrganizationAlias,
  type OryGatewayRun,
  selectOrganization,
} from './ory-harness'
import { matchesOryRegistration, type OryGatewayUrls } from './ory-urls'

const ENGINE_IO_HANDSHAKE_PATH = '/ws/socket.io/?EIO=4&transport=polling'

export interface BrowserEvidence {
  webSockets: number
  socketErrors: number
  namespaceAdmissions: number
  namespaceRefusals: number
  namespaceDisconnects: number
  serverCloses: number
  registrationRequests: number
  headerOrganizationIds: string[]
  socketOrganizationIds: string[]
}

export interface OrganizationTransportBaseline {
  namespaceAdmissions: number
  socketOrganizationIds: number
  headerOrganizationIds?: number
}

export function latestSequence(events: GatewayEvent[]): number {
  return events.reduce((latest, event) => Math.max(latest, event.sequence), 0)
}

export function latestEvent(
  events: GatewayEvent[],
  alias: OrganizationAlias | 'none'
): GatewayEvent {
  const event = [...events].reverse().find((item) => item.organizationAlias === alias)
  if (!event) throw new Error(`The companion harness has no correlated ${alias} gateway event.`)
  return event
}

export function assertProbePath(path: string, frontendUrl: URL): void {
  const url = new URL(path, frontendUrl)
  if (url.origin !== frontendUrl.origin || !url.pathname.startsWith('/api/')) {
    throw new Error('The companion harness supplied a probe outside the frontend API proxy.')
  }
}

export function observeBrowser(page: Page, urls: OryGatewayUrls): BrowserEvidence {
  const evidence: BrowserEvidence = {
    webSockets: 0,
    socketErrors: 0,
    namespaceAdmissions: 0,
    namespaceRefusals: 0,
    namespaceDisconnects: 0,
    serverCloses: 0,
    registrationRequests: 0,
    headerOrganizationIds: [],
    socketOrganizationIds: [],
  }
  page.on('request', (request) => {
    const requestUrl = new URL(request.url())
    if (matchesOryRegistration(requestUrl, urls)) evidence.registrationRequests += 1
    if (!requestUrl.pathname.startsWith('/api/')) return
    const organizationId = request.headers()['x-selected-org']
    if (organizationId) evidence.headerOrganizationIds.push(organizationId)
  })
  page.on('websocket', (socket) => {
    if (new URL(socket.url()).pathname !== '/ws/socket.io/') return
    evidence.webSockets += 1
    socket.on('framesent', (frame) => {
      if (typeof frame.payload !== 'string' || !frame.payload.startsWith('40{')) return
      try {
        const payload = JSON.parse(frame.payload.slice(2)) as { org_id?: unknown }
        if (typeof payload.org_id === 'string') evidence.socketOrganizationIds.push(payload.org_id)
      } catch {
        // Socket.IO frames are inspected only in memory; non-JSON packets have no org evidence.
      }
    })
    socket.on('framereceived', (frame) => {
      if (typeof frame.payload !== 'string') return
      if (frame.payload.startsWith('40')) evidence.namespaceAdmissions += 1
      if (frame.payload.startsWith('44')) evidence.namespaceRefusals += 1
      if (frame.payload === '41' || frame.payload.startsWith('41/')) {
        evidence.namespaceDisconnects += 1
      }
    })
    socket.on('socketerror', () => {
      evidence.socketErrors += 1
    })
    socket.on('close', () => {
      evidence.serverCloses += 1
    })
  })
  return evidence
}

export async function requestStatus(
  page: Page,
  path: string,
  selectedOrganizationId: string | null = null
): Promise<number> {
  return page.evaluate(
    async ({ url, organizationId }) => {
      const headers = organizationId ? { 'X-Selected-Org': organizationId } : undefined
      return (await fetch(url, { credentials: 'include', headers })).status
    },
    { url: path, organizationId: selectedOrganizationId }
  )
}

export async function waitForOrganizationTransport(
  evidence: BrowserEvidence,
  baseline: OrganizationTransportBaseline,
  organizationId: string
): Promise<void> {
  await expect
    .poll(() => evidence.namespaceAdmissions)
    .toBeGreaterThan(baseline.namespaceAdmissions)
  await expect
    .poll(() =>
      evidence.socketOrganizationIds.slice(baseline.socketOrganizationIds).includes(organizationId)
    )
    .toBe(true)
  const headerStart = baseline.headerOrganizationIds
  if (headerStart === undefined) return
  await expect
    .poll(() => evidence.headerOrganizationIds.slice(headerStart).includes(organizationId))
    .toBe(true)
}

/** A navigation replaces the socket; server events are current only once the new one is admitted. */
export async function navigateAndWaitForTransport(
  page: Page,
  evidence: BrowserEvidence,
  path: string,
  organizationId: string
): Promise<void> {
  const baseline = {
    namespaceAdmissions: evidence.namespaceAdmissions,
    socketOrganizationIds: evidence.socketOrganizationIds.length,
  }
  await page.goto(path)
  await waitForOrganizationTransport(evidence, baseline, organizationId)
}

/**
 * The application drops a selection as soon as an API call rejects it, which can tear the socket
 * down before its CONNECT is sent. Hold API requests until the gateway has answered that CONNECT.
 */
export async function reloadUntilSocketRefused(
  page: Page,
  evidence: BrowserEvidence,
  organizationId: string
): Promise<void> {
  const refusals = evidence.namespaceRefusals
  const sent = evidence.socketOrganizationIds.length
  let release = () => {}
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  const apiRequests = (url: URL) => url.pathname.startsWith('/api/')
  await page.route(apiRequests, async (route) => {
    await released
    await route.continue()
  })
  try {
    await page.reload()
    await expect.poll(() => evidence.namespaceRefusals).toBeGreaterThan(refusals)
    expect(evidence.socketOrganizationIds.slice(sent).includes(organizationId)).toBe(true)
  } finally {
    release()
    await page.unrouteAll({ behavior: 'wait' })
  }
}

export async function selectOrganizationAndWaitForTransport(
  page: Page,
  evidence: BrowserEvidence,
  organization: GatewayFixtures['organizations'][OrganizationAlias],
  currentOrganizationName?: string
): Promise<void> {
  const baseline = {
    namespaceAdmissions: evidence.namespaceAdmissions,
    socketOrganizationIds: evidence.socketOrganizationIds.length,
  }
  await selectOrganization(page, organization, currentOrganizationName)
  await waitForOrganizationTransport(evidence, baseline, organization.id)
}

export async function assertDeniedSocketRefusal(input: {
  page: Page
  evidence: BrowserEvidence
  run: Pick<OryGatewayRun, 'readEvents'>
  afterSequence: number
  organizationAlias: OrganizationAlias
  serviceAlias: string
}): Promise<GatewayEvent[]> {
  const before = {
    webSockets: input.evidence.webSockets,
    socketErrors: input.evidence.socketErrors,
    namespaceAdmissions: input.evidence.namespaceAdmissions,
  }
  await input.page.reload()
  await expect.poll(() => input.evidence.socketErrors).toBeGreaterThan(before.socketErrors)
  expect(input.evidence.webSockets).toBeGreaterThan(before.webSockets)
  expect(input.evidence.namespaceAdmissions).toBe(before.namespaceAdmissions)
  expect(await requestStatus(input.page, ENGINE_IO_HANDSHAKE_PATH)).toBe(403)

  const events = await input.run.readEvents(input.afterSequence)
  expect(events).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        serviceAlias: input.serviceAlias,
        httpStatus: 403,
        organizationAlias: 'none',
        namespaceOutcome: 'not_attempted',
        policyDecisionClass: 'service_denied',
      }),
    ])
  )
  const namespaceAttempts = events.filter((event) => event.namespaceOutcome !== 'not_attempted')
  expect(
    namespaceAttempts.every(
      (event) =>
        event.organizationAlias === input.organizationAlias &&
        event.namespaceOutcome === 'denied' &&
        event.policyDecisionClass === 'service_denied'
    )
  ).toBe(true)
  expect(
    events.every(
      (event) => event.namespaceOutcome !== 'admitted' && event.eventDelivery !== 'delivered'
    )
  ).toBe(true)
  return events
}

export async function observeDeniedIntervalWithProbes(input: {
  page: Page
  evidence: BrowserEvidence
  run: Pick<OryGatewayRun, 'observeDeniedInterval'>
  revision: string
  selectedOrganizationId: string
  selectedEventProbe: string
}): Promise<GatewayEvent[]> {
  const before = {
    socketErrors: input.evidence.socketErrors,
    namespaceAdmissions: input.evidence.namespaceAdmissions,
  }
  let observerDone = false
  const observing = input.run
    .observeDeniedInterval({ revision: input.revision, durationMilliseconds: 5_000 })
    .finally(() => {
      observerDone = true
    })
  let probeFailed = false
  let probeFailure: unknown
  let probeCount = 0
  while (!observerDone) {
    const cycleBefore = {
      webSockets: input.evidence.webSockets,
      socketErrors: input.evidence.socketErrors,
      namespaceAdmissions: input.evidence.namespaceAdmissions,
    }
    try {
      await input.page.reload()
      await expect.poll(() => input.evidence.socketErrors).toBeGreaterThan(cycleBefore.socketErrors)
      expect(input.evidence.webSockets).toBeGreaterThan(cycleBefore.webSockets)
      expect(input.evidence.namespaceAdmissions).toBe(cycleBefore.namespaceAdmissions)
      expect(await requestStatus(input.page, ENGINE_IO_HANDSHAKE_PATH)).toBe(403)
      expect(
        await requestStatus(input.page, input.selectedEventProbe, input.selectedOrganizationId)
      ).toBeGreaterThanOrEqual(400)
      probeCount += 1
    } catch (error) {
      probeFailed = true
      probeFailure = error
      break
    }
  }

  let interval: GatewayEvent[] | undefined
  let observationFailed = false
  let observationFailure: unknown
  try {
    interval = await observing
  } catch (error) {
    observationFailed = true
    observationFailure = error
  }
  if (observationFailed) throw observationFailure
  if (probeFailed) throw probeFailure
  expect(probeCount).toBeGreaterThan(0)
  expect(input.evidence.socketErrors).toBeGreaterThan(before.socketErrors)
  expect(input.evidence.namespaceAdmissions).toBe(before.namespaceAdmissions)
  if (interval === undefined) throw new Error('The gateway denial observer returned no interval.')
  return interval
}

export async function verifyDeniedOrganizationSelection(input: {
  page: Page
  evidence: BrowserEvidence
  run: Pick<OryGatewayRun, 'readEvents' | 'observeDeniedInterval'>
  afterDisconnectionSequence: number
  revision: string
  organizationId: string
  serviceAlias: string
  selectedEventProbe: string
}): Promise<number> {
  await input.page.evaluate(
    (id) => localStorage.setItem('selectedOrganizationId', id),
    input.organizationId
  )
  await input.page.reload()
  await expect(input.page.getByRole('heading', { name: /dashboard/i })).toBeVisible()
  expect(await input.page.evaluate(() => localStorage.getItem('selectedOrganizationId'))).toBe(
    input.organizationId
  )
  const afterSequence = Math.max(
    input.afterDisconnectionSequence,
    latestSequence(await input.run.readEvents())
  )
  const admissionsAtStart = input.evidence.namespaceAdmissions
  await assertDeniedSocketRefusal({
    page: input.page,
    evidence: input.evidence,
    run: input.run,
    afterSequence,
    organizationAlias: 'org-a',
    serviceAlias: input.serviceAlias,
  })
  expect(input.evidence.namespaceAdmissions).toBe(admissionsAtStart)

  const socketErrorsBeforeObservation = input.evidence.socketErrors
  const interval = await observeDeniedIntervalWithProbes({
    page: input.page,
    evidence: input.evidence,
    run: input.run,
    revision: input.revision,
    selectedOrganizationId: input.organizationId,
    selectedEventProbe: input.selectedEventProbe,
  })
  expect(interval).toContainEqual(
    expect.objectContaining({
      serviceAlias: input.serviceAlias,
      httpStatus: 403,
      organizationAlias: 'none',
      namespaceOutcome: 'not_attempted',
      policyDecisionClass: 'service_denied',
    })
  )
  const namespaceAttempts = interval.filter((event) => event.namespaceOutcome !== 'not_attempted')
  expect(
    namespaceAttempts.every(
      (event) =>
        event.organizationAlias === 'org-a' &&
        event.namespaceOutcome === 'denied' &&
        event.policyDecisionClass === 'service_denied'
    )
  ).toBe(true)
  expect(
    interval.every(
      (event) => event.namespaceOutcome !== 'admitted' && event.eventDelivery !== 'delivered'
    )
  ).toBe(true)
  expect(input.evidence.socketErrors).toBeGreaterThan(socketErrorsBeforeObservation)
  expect(input.evidence.namespaceAdmissions).toBe(admissionsAtStart)
  return admissionsAtStart
}
