import { expect, type Page, test } from '@playwright/test'
import {
  assertRedactedReport,
  completeActivation,
  createPage,
  type GatewayEvent,
  gatewayFrontendUrl,
  loadOryGatewayHarness,
  type OrganizationAlias,
  observeActivationOperations,
  observeBrowser,
  openPrivateHandoff,
  redactTransportEvidence,
  selectOrganization,
  submitLogin,
  verifyRuntimeProvenance,
} from './ory-harness'

const frontend = gatewayFrontendUrl()
test.setTimeout(300_000)
test.describe.configure({ mode: 'serial' })

async function requestStatus(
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

function latestEvent(events: GatewayEvent[], alias: OrganizationAlias | 'none'): GatewayEvent {
  const event = [...events].reverse().find((item) => item.organizationAlias === alias)
  if (!event) throw new Error(`The companion harness has no correlated ${alias} gateway event.`)
  return event
}

function assertProbePath(path: string, frontendUrl: URL): void {
  const url = new URL(path, frontendUrl)
  if (url.origin !== frontendUrl.origin || !url.pathname.startsWith('/api/')) {
    throw new Error('The companion harness supplied a probe outside the frontend API proxy.')
  }
}

test('Ory invite activation and selected-organization access through the shared gateway', async ({
  browser,
}, testInfo) => {
  const run = await loadOryGatewayHarness(frontend)
  const contexts: Array<() => Promise<void>> = []
  let activePolicy: { subjectAlias: string; serviceAlias: string } | null = null
  try {
    const provenance = await run.readRuntimeProvenance()
    verifyRuntimeProvenance(provenance)
    const fixtures = await run.provision()
    for (const path of Object.values(fixtures.probes)) assertProbePath(path, frontend)

    const codeContext = await createPage(browser, frontend.origin)
    contexts.push(codeContext.close)
    const codeBrowser = observeBrowser(codeContext.page)
    const codeOperations = observeActivationOperations(codeContext.page)
    await completeActivation(codeContext.page, fixtures.codeHandoff, fixtures.invitee.password)
    expect(codeOperations.settingsWrites).toBe(1)
    expect(codeOperations.logoutFlowCreates).toBe(1)
    expect(codeOperations.logoutCompletions).toBe(1)
    expect(codeBrowser.registrationRequests).toBe(0)
    await submitLogin(codeContext.page, fixtures.invitee)
    await expect(codeContext.page).toHaveURL(`${frontend.origin}/`)
    await expect(codeContext.page.getByRole('heading', { name: /dashboard/i })).toBeVisible()
    expect(await requestStatus(codeContext.page, '/api/__ory/sessions/whoami')).toBe(200)
    await codeContext.page.reload()
    await expect(codeContext.page.getByRole('heading', { name: /dashboard/i })).toBeVisible()

    await selectOrganization(codeContext.page, fixtures.organizations['org-a'])
    await codeContext.page.goto('/organizations')
    await expect(codeContext.page.getByRole('heading', { name: /organizations/i })).toBeVisible()
    const codeSelectedOrgA = await codeContext.page.evaluate(() =>
      localStorage.getItem('selectedOrganizationId')
    )
    await requestStatus(codeContext.page, fixtures.probes.http, codeSelectedOrgA)
    let events = await run.readEvents()
    const orgA = latestEvent(events, 'org-a')
    expect(orgA.httpStatus).toBe(200)
    expect(orgA.upgradeStatus).toBe(101)
    expect(orgA.namespaceOutcome).toBe('admitted')
    const orgAReport = redactTransportEvidence(orgA, {
      selectedOrganizationId: codeSelectedOrgA,
      headerOrganizationId: codeBrowser.headerOrganizationIds.at(-1) ?? null,
      socketOrganizationId: codeBrowser.socketOrganizationIds.at(-1) ?? null,
    })
    expect(Object.values(orgAReport.organizationEqualities).every(Boolean)).toBe(true)

    await codeContext.page.goto('/')
    await selectOrganization(codeContext.page, fixtures.organizations['org-b'])
    await codeContext.page.goto('/organizations')
    await expect(codeContext.page.getByRole('heading', { name: /organizations/i })).toBeVisible()
    const codeSelectedOrgB = await codeContext.page.evaluate(() =>
      localStorage.getItem('selectedOrganizationId')
    )
    await requestStatus(codeContext.page, fixtures.probes.event, codeSelectedOrgB)
    events = await run.readEvents(orgA.sequence)
    const orgB = latestEvent(events, 'org-b')
    const orgBReport = redactTransportEvidence(orgB, {
      selectedOrganizationId: codeSelectedOrgB,
      headerOrganizationId: codeBrowser.headerOrganizationIds.at(-1) ?? null,
      socketOrganizationId: codeBrowser.socketOrganizationIds.at(-1) ?? null,
    })
    expect(orgB.httpStatus).toBe(200)
    expect(orgB.upgradeStatus).toBe(101)
    expect(orgB.namespaceOutcome).toBe('admitted')
    expect(Object.values(orgBReport.organizationEqualities).every(Boolean)).toBe(true)

    const replacementContext = await browser.newContext({ baseURL: frontend.origin })
    contexts.push(() => replacementContext.close())
    const activationPage = await replacementContext.newPage()
    const replacementPage = await replacementContext.newPage()
    const replacementOperations = observeActivationOperations(activationPage)
    await replacementContext.addInitScript(
      (organizationId) => localStorage.setItem('selectedOrganizationId', organizationId),
      fixtures.organizations['org-a'].id
    )
    let releaseCleanupRead: () => void = () => undefined
    let signalCleanupRead: () => void = () => undefined
    const holdCleanupRead = new Promise<void>((resolve) => {
      releaseCleanupRead = resolve
    })
    const cleanupReadPaused = new Promise<void>((resolve) => {
      signalCleanupRead = resolve
    })
    let hasPausedCleanupRead = false
    await activationPage.route('**/api/__ory/sessions/whoami', async (route) => {
      if (replacementOperations.settingsWrites > 0 && !hasPausedCleanupRead) {
        hasPausedCleanupRead = true
        signalCleanupRead()
        await holdCleanupRead
      }
      await route.continue()
    })
    await openPrivateHandoff(activationPage, fixtures.replacementHandoff.entryUrl)
    await activationPage.getByLabel(/recovery code/i).fill(fixtures.replacementHandoff.recoveryCode)
    await activationPage.getByRole('button', { name: /continue/i }).click()
    await activationPage.getByLabel(/^password$/i).fill(fixtures.invitee.password)
    await activationPage.getByRole('button', { name: /set password/i }).click()
    await cleanupReadPaused

    await replacementPage.goto('/')
    await expect(replacementPage.getByRole('heading', { name: /dashboard/i })).toBeVisible()
    await replacementPage.getByRole('banner').getByRole('button').last().click()
    await replacementPage.getByRole('menuitem', { name: /logout/i }).click()
    await expect(replacementPage.getByRole('heading', { name: /sign in/i })).toBeVisible()
    await submitLogin(replacementPage, fixtures.invitee)
    await expect(replacementPage.getByRole('heading', { name: /dashboard/i })).toBeVisible()
    await selectOrganization(replacementPage, fixtures.organizations['org-a'])
    releaseCleanupRead()
    await expect(activationPage.getByRole('alert')).toContainText(
      /sign-in changed during activation/i
    )
    expect(replacementOperations.settingsWrites).toBe(1)
    expect(replacementOperations.logoutFlowCreates).toBe(0)
    expect(replacementOperations.logoutCompletions).toBe(0)
    const replacementSelection = await replacementPage.evaluate(() =>
      localStorage.getItem('selectedOrganizationId')
    )
    expect(replacementSelection).toBe(fixtures.organizations['org-a'].id)
    await replacementPage.reload()
    await expect(replacementPage.getByRole('heading', { name: /dashboard/i })).toBeVisible()
    expect(await requestStatus(replacementPage, '/api/__ory/sessions/whoami')).toBe(200)

    const linkContext = await createPage(browser, frontend.origin)
    contexts.push(linkContext.close)
    const linkBrowser = observeBrowser(linkContext.page)
    const linkOperations = observeActivationOperations(linkContext.page)
    await completeActivation(linkContext.page, fixtures.linkHandoff, fixtures.linkInvitee.password)
    expect(linkOperations.settingsWrites).toBe(1)
    expect(linkOperations.logoutFlowCreates).toBe(1)
    expect(linkOperations.logoutCompletions).toBe(1)
    expect(linkBrowser.registrationRequests).toBe(0)
    await submitLogin(linkContext.page, fixtures.linkInvitee)
    await expect(linkContext.page.getByRole('heading', { name: /dashboard/i })).toBeVisible()
    await selectOrganization(linkContext.page, fixtures.organizations['org-a'])

    const serviceContext = await createPage(browser, frontend.origin)
    contexts.push(serviceContext.close)
    await submitLogin(serviceContext.page, fixtures.serviceDeniedIdentity)
    await expect(serviceContext.page.getByRole('heading', { name: /dashboard/i })).toBeVisible()
    const authenticatedWhoami = await requestStatus(
      serviceContext.page,
      '/api/__ory/sessions/whoami'
    )
    const serviceStatus = await requestStatus(serviceContext.page, fixtures.probes.service)
    events = await run.readEvents()
    expect(authenticatedWhoami).toBe(200)
    expect(serviceStatus).toBeGreaterThanOrEqual(400)
    expect(latestEvent(events, 'none').policyDecisionClass).toBe('service_denied')

    const anonymousContext = await createPage(browser, frontend.origin)
    contexts.push(anonymousContext.close)
    await anonymousContext.page.goto('/login')
    expect(await requestStatus(anonymousContext.page, '/api/__ory/sessions/whoami')).toBe(401)
    const anonymousStatus = await requestStatus(anonymousContext.page, fixtures.probes.service)
    expect(anonymousStatus).toBeGreaterThanOrEqual(400)
    events = await run.readEvents()
    expect(events.some((item) => item.policyDecisionClass === 'signed_out')).toBe(true)

    const nonmemberId = fixtures.organizations.nonmember.id
    await linkContext.page.evaluate(
      (id) => localStorage.setItem('selectedOrganizationId', id),
      nonmemberId
    )
    await linkContext.page.reload()
    await expect(linkContext.page.getByRole('heading', { name: /dashboard/i })).toBeVisible()
    const tenantStatus = await requestStatus(linkContext.page, fixtures.probes.tenant, nonmemberId)
    events = await run.readEvents()
    const nonmember = latestEvent(events, 'nonmember')
    expect(tenantStatus).toBeGreaterThanOrEqual(400)
    expect(nonmember.namespaceOutcome).toBe('denied')
    expect(nonmember.policyDecisionClass).toBe('tenant_denied')
    expect(nonmember.eventDelivery).toBe('not_delivered')

    await selectOrganization(linkContext.page, fixtures.organizations['org-a'])
    events = await run.readEvents()
    const admitted = latestEvent(events, 'org-a')
    expect(admitted.namespaceOutcome).toBe('admitted')
    const policyTarget = {
      subjectAlias: fixtures.identityAliases.linkInvitee,
      serviceAlias: fixtures.serviceAlias,
    }
    const policy = await run.commitServiceDenial(policyTarget)
    activePolicy = policyTarget
    expect(policy.revision.length).toBeGreaterThan(0)
    expect(policy.timeline).toMatch(/^(monotonic|verified_common_timebase)$/)
    expect(policy.uncertaintyMilliseconds).toBeGreaterThanOrEqual(0)
    const disconnect = await run.waitForDisconnect({
      revision: policy.revision,
      timeoutMilliseconds: 60_000,
    })
    expect(linkBrowser.namespaceDisconnects + linkBrowser.serverCloses).toBeGreaterThan(0)
    expect(disconnect.revision).toBe(policy.revision)
    expect(disconnect.timeline).toBe(policy.timeline)
    expect(disconnect.start).toBe(policy.effectiveCommitTime)
    expect(disconnect.elapsedMilliseconds).toBeGreaterThanOrEqual(0)
    expect(disconnect.uncertaintyMilliseconds).toBeGreaterThanOrEqual(0)
    expect(disconnect.serverInitiated).toBe(true)
    expect(disconnect.roomRemovalCorrelated).toBe(true)
    expect(disconnect.connectionTerminationCorrelated).toBe(true)
    expect(disconnect.elapsedMilliseconds + disconnect.uncertaintyMilliseconds).toBeLessThanOrEqual(
      60_000
    )

    const deniedContext = await createPage(browser, frontend.origin)
    contexts.push(deniedContext.close)
    const deniedBrowser = observeBrowser(deniedContext.page)
    await submitLogin(deniedContext.page, fixtures.linkInvitee)
    await expect(deniedContext.page.getByRole('heading', { name: /dashboard/i })).toBeVisible()
    expect(await requestStatus(deniedContext.page, '/api/__ory/sessions/whoami')).toBe(200)
    await selectOrganization(deniedContext.page, fixtures.organizations['org-a'])
    events = await run.readEvents(admitted.sequence)
    const freshDeniedHandshake = latestEvent(events, 'org-a')
    expect(freshDeniedHandshake.namespaceOutcome).toBe('denied')
    expect(freshDeniedHandshake.policyDecisionClass).toBe('service_denied')
    const deniedInterval = await run.observeDeniedInterval({
      revision: policy.revision,
      durationMilliseconds: 1_000,
    })
    expect(
      deniedInterval.every(
        (item) => item.namespaceOutcome !== 'admitted' && item.eventDelivery !== 'delivered'
      )
    ).toBe(true)

    await run.restoreService(policyTarget)
    activePolicy = null
    await deniedContext.page.reload()
    await expect(deniedContext.page.getByRole('heading', { name: /dashboard/i })).toBeVisible()
    events = await run.readEvents(freshDeniedHandshake.sequence)
    const restored = latestEvent(events, 'org-a')
    expect(restored.namespaceOutcome).toBe('admitted')
    expect(
      Object.values(
        redactTransportEvidence(restored, {
          selectedOrganizationId: fixtures.organizations['org-a'].id,
          headerOrganizationId: deniedBrowser.headerOrganizationIds.at(-1) ?? null,
          socketOrganizationId: deniedBrowser.socketOrganizationIds.at(-1) ?? null,
        }).organizationEqualities
      ).every(Boolean)
    ).toBe(true)

    const replayContext = await createPage(browser, frontend.origin)
    contexts.push(replayContext.close)
    await openPrivateHandoff(replayContext.page, fixtures.replayHandoff.entryUrl)
    await replayContext.page.getByLabel(/recovery code/i).fill(fixtures.replayHandoff.recoveryCode)
    await replayContext.page.getByRole('button', { name: /continue/i }).click()
    await expect(replayContext.page.getByRole('alert')).toContainText(
      /invalid|expired|already used/i
    )
    await expect(replayContext.page.getByLabel(/^password$/i)).toHaveCount(0)

    const disabledContext = await createPage(browser, frontend.origin)
    contexts.push(disabledContext.close)
    await submitLogin(disabledContext.page, fixtures.disabledIdentity)
    await expect(disabledContext.page.getByRole('alert')).toContainText(/account is disabled/i)
    await expect(disabledContext.page.getByRole('heading', { name: /dashboard/i })).toHaveCount(0)

    const signOutTrigger = codeContext.page.getByRole('banner').getByRole('button').last()
    await signOutTrigger.click()
    await codeContext.page.getByRole('menuitem', { name: /logout/i }).click()
    await expect(codeContext.page.getByRole('heading', { name: /sign in/i })).toBeVisible()
    await codeContext.page.goto('/')
    await expect(codeContext.page).toHaveURL(/\/login$/)

    const safeEvents = events.map((event) => ({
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
    }))
    const report = {
      correlationId: run.correlationId,
      provenance: {
        frontendSourceRevision: provenance.observed.frontendSourceRevision,
        frontendArtifactIdentity: provenance.observed.frontendArtifactIdentity,
        sdkVersion: provenance.observed.sdkVersion,
        lockIntegrity: provenance.observed.lockIntegrity,
        backendSourceRevision: provenance.observed.backendSourceRevision,
        policySourceRevision: provenance.observed.policySourceRevision,
        kratosImageDigest: provenance.observed.kratosImageDigest,
        kratosVersion: provenance.observed.kratosVersion,
        oathkeeperImageDigest: provenance.observed.oathkeeperImageDigest,
        oathkeeperVersion: provenance.observed.oathkeeperVersion,
      },
      activation: {
        code: true,
        link: true,
        replayRejected: true,
        disabledIdentity: true,
        cookieRestored: true,
        logout: true,
        publicRegistrationRequests:
          codeBrowser.registrationRequests + linkBrowser.registrationRequests,
        replacement: {
          detected: true,
          logoutFlowCreates: replacementOperations.logoutFlowCreates,
          logoutCompletions: replacementOperations.logoutCompletions,
          secondPageAuthenticated: true,
          selectionSurvived: replacementSelection === fixtures.organizations['org-a'].id,
        },
      },
      organization: [orgAReport, orgBReport],
      denial: { signedOut: true, serviceDeniedWhileAuthenticated: true, tenantDenied: true },
      revocation: {
        revision: policy.revision,
        elapsedMilliseconds: disconnect.elapsedMilliseconds,
        uncertaintyMilliseconds: disconnect.uncertaintyMilliseconds,
        serverInitiated: disconnect.serverInitiated,
        roomRemovalCorrelated: disconnect.roomRemovalCorrelated,
        connectionTerminationCorrelated: disconnect.connectionTerminationCorrelated,
        freshHandshakeDenied: true,
        restoreAdmitted: true,
      },
      events: safeEvents,
    }
    assertRedactedReport(report)
    await testInfo.attach('ory-gateway-redacted-evidence.json', {
      body: JSON.stringify(report, null, 2),
      contentType: 'application/json',
    })
  } finally {
    try {
      if (activePolicy) await run.restoreService(activePolicy)
    } finally {
      try {
        await Promise.all(contexts.map((close) => close()))
      } finally {
        await run.cleanup()
      }
    }
  }
})
