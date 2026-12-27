import { expect, test } from '@playwright/test'
import {
  completeActivation,
  createPage,
  type GatewayEvent,
  gatewayFrontendUrl,
  loadOryGatewayHarness,
  type OrganizationAlias,
  observeActivationOperations,
  openPrivateHandoff,
  redactTransportEvidence,
  submitLogin,
  verifyRuntimeProvenance,
} from './ory-harness'
import { endSessionThroughKratos, pauseActivationAtCleanup } from './ory-replacement'
import { assertRedactedReport, gatewayReport } from './ory-report'
import {
  assertProbePath,
  latestSequence,
  observeBrowser,
  requestStatus,
  selectOrganizationAndWaitForTransport,
  verifyDeniedOrganizationSelection,
  waitForOrganizationTransport,
} from './ory-transport'
import { resolveOryGatewayUrls } from './ory-urls'

const frontend = gatewayFrontendUrl()
const oryUrls = resolveOryGatewayUrls(process.env.VITE_ORY_SDK_URL, frontend.origin)
test.setTimeout(300_000)
test.describe.configure({ mode: 'serial' })

function latestEvent(events: GatewayEvent[], alias: OrganizationAlias | 'none'): GatewayEvent {
  const event = [...events].reverse().find((item) => item.organizationAlias === alias)
  if (!event) throw new Error(`The companion harness has no correlated ${alias} gateway event.`)
  return event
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
    const codeBrowser = observeBrowser(codeContext.page, oryUrls)
    const codeOperations = observeActivationOperations(codeContext.page, oryUrls)
    await completeActivation(codeContext.page, fixtures.codeHandoff, fixtures.invitee.password)
    expect(codeOperations.settingsWrites).toBe(1)
    expect(codeOperations.logoutFlowCreates).toBe(1)
    expect(codeOperations.logoutCompletions).toBe(1)
    expect(codeBrowser.registrationRequests).toBe(0)
    await submitLogin(codeContext.page, fixtures.invitee)
    await expect(codeContext.page).toHaveURL(`${frontend.origin}/`)
    await expect(codeContext.page.getByRole('heading', { name: /dashboard/i })).toBeVisible()
    expect(await requestStatus(codeContext.page, oryUrls.whoami.href)).toBe(200)
    await codeContext.page.reload()
    await expect(codeContext.page.getByRole('heading', { name: /dashboard/i })).toBeVisible()

    await selectOrganizationAndWaitForTransport(
      codeContext.page,
      codeBrowser,
      fixtures.organizations['org-a']
    )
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
    await selectOrganizationAndWaitForTransport(
      codeContext.page,
      codeBrowser,
      fixtures.organizations['org-b'],
      fixtures.organizations['org-a'].name
    )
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
    // Positive control: without it, "not delivered" below would pass with a silent event source.
    expect(orgB.eventDelivery).toBe('delivered')
    expect(Object.values(orgBReport.organizationEqualities).every(Boolean)).toBe(true)

    const replacementContext = await browser.newContext({ baseURL: frontend.origin })
    contexts.push(() => replacementContext.close())
    const activationPage = await replacementContext.newPage()
    const replacementPage = await replacementContext.newPage()
    const replacementOperations = observeActivationOperations(activationPage, oryUrls)
    await replacementContext.addInitScript(
      (organizationId) => localStorage.setItem('selectedOrganizationId', organizationId),
      fixtures.organizations['org-a'].id
    )
    const pending = await pauseActivationAtCleanup(
      activationPage,
      replacementOperations,
      fixtures.replacementHandoff,
      fixtures.invitee.password,
      oryUrls
    )

    await replacementPage.goto('/login')
    await endSessionThroughKratos(replacementPage, oryUrls)
    await submitLogin(replacementPage, fixtures.invitee)
    await expect(replacementPage.getByRole('heading', { name: /dashboard/i })).toBeVisible()
    pending.release()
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
    expect(await requestStatus(replacementPage, oryUrls.whoami.href)).toBe(200)

    // A changed selection reloads the activation page; the abandoned cleanup must not resume.
    const changedContext = await browser.newContext({ baseURL: frontend.origin })
    contexts.push(() => changedContext.close())
    const reloadedPage = await changedContext.newPage()
    const otherPage = await changedContext.newPage()
    const reloadedOperations = observeActivationOperations(reloadedPage, oryUrls)
    const abandoned = await pauseActivationAtCleanup(
      reloadedPage,
      reloadedOperations,
      fixtures.changedSelectionHandoff,
      fixtures.invitee.password,
      oryUrls
    )
    await otherPage.goto('/login')
    const reloaded = reloadedPage.waitForEvent('load')
    await otherPage.evaluate(
      (id) => localStorage.setItem('selectedOrganizationId', id),
      fixtures.organizations['org-b'].id
    )
    await reloaded
    abandoned.release()
    await expect(
      reloadedPage.getByRole('status').filter({ hasText: /your password was saved/i })
    ).toBeVisible()
    expect(reloadedOperations.settingsWrites).toBe(1)
    expect(reloadedOperations.logoutFlowCreates).toBe(0)
    expect(reloadedOperations.logoutCompletions).toBe(0)

    const linkContext = await createPage(browser, frontend.origin)
    contexts.push(linkContext.close)
    const linkBrowser = observeBrowser(linkContext.page, oryUrls)
    const linkOperations = observeActivationOperations(linkContext.page, oryUrls)
    await completeActivation(linkContext.page, fixtures.linkHandoff, fixtures.linkInvitee.password)
    expect(linkOperations.settingsWrites).toBe(1)
    expect(linkOperations.logoutFlowCreates).toBe(1)
    expect(linkOperations.logoutCompletions).toBe(1)
    expect(linkBrowser.registrationRequests).toBe(0)
    await submitLogin(linkContext.page, fixtures.linkInvitee)
    await expect(linkContext.page.getByRole('heading', { name: /dashboard/i })).toBeVisible()
    await selectOrganizationAndWaitForTransport(
      linkContext.page,
      linkBrowser,
      fixtures.organizations['org-a']
    )

    const serviceContext = await createPage(browser, frontend.origin)
    contexts.push(serviceContext.close)
    await submitLogin(serviceContext.page, fixtures.serviceDeniedIdentity)
    await expect(serviceContext.page.getByRole('heading', { name: /dashboard/i })).toBeVisible()
    const authenticatedWhoami = await requestStatus(serviceContext.page, oryUrls.whoami.href)
    const serviceStatus = await requestStatus(serviceContext.page, fixtures.probes.service)
    events = await run.readEvents()
    expect(authenticatedWhoami).toBe(200)
    expect(serviceStatus).toBeGreaterThanOrEqual(400)
    expect(latestEvent(events, 'none').policyDecisionClass).toBe('service_denied')

    const anonymousContext = await createPage(browser, frontend.origin)
    contexts.push(anonymousContext.close)
    await anonymousContext.page.goto('/login')
    expect(await requestStatus(anonymousContext.page, oryUrls.whoami.href)).toBe(401)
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

    await linkContext.page.evaluate(() => localStorage.removeItem('selectedOrganizationId'))
    await linkContext.page.reload()
    await expect(linkContext.page.getByRole('heading', { name: /dashboard/i })).toBeVisible()
    await selectOrganizationAndWaitForTransport(
      linkContext.page,
      linkBrowser,
      fixtures.organizations['org-a']
    )
    events = await run.readEvents()
    const admitted = latestEvent(events, 'org-a')
    expect(admitted.namespaceOutcome).toBe('admitted')
    const policyTarget = {
      subjectAlias: fixtures.identityAliases.linkInvitee,
      serviceAlias: fixtures.serviceAlias,
    }
    const beforeRevocation = {
      disconnects: linkBrowser.namespaceDisconnects + linkBrowser.serverCloses,
      sockets: linkBrowser.webSockets,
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
    await expect
      .poll(() => linkBrowser.namespaceDisconnects + linkBrowser.serverCloses)
      .toBeGreaterThan(beforeRevocation.disconnects)
    const admissionsAtRevocation = linkBrowser.namespaceAdmissions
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
    const afterDisconnectionSequence = latestSequence(await run.readEvents())

    const deniedContext = await createPage(browser, frontend.origin)
    contexts.push(deniedContext.close)
    const deniedBrowser = observeBrowser(deniedContext.page, oryUrls)
    await submitLogin(deniedContext.page, fixtures.linkInvitee)
    await expect(deniedContext.page.getByRole('heading', { name: /dashboard/i })).toBeVisible()
    expect(await requestStatus(deniedContext.page, oryUrls.whoami.href)).toBe(200)
    const deniedAdmissionsAtStart = await verifyDeniedOrganizationSelection({
      page: deniedContext.page,
      evidence: deniedBrowser,
      run,
      afterDisconnectionSequence,
      revision: policy.revision,
      organizationId: fixtures.organizations['org-a'].id,
      serviceAlias: fixtures.serviceAlias,
      selectedEventProbe: fixtures.probes.event,
    })
    expect(deniedBrowser.namespaceAdmissions).toBe(deniedAdmissionsAtStart)
    // The revoked page may retry its socket; no retry may be admitted.
    expect(linkBrowser.namespaceAdmissions).toBe(admissionsAtRevocation)
    const reconnectAttempts = linkBrowser.webSockets - beforeRevocation.sockets

    const beforeRestore = {
      sequence: latestSequence(await run.readEvents()),
      namespaceAdmissions: deniedBrowser.namespaceAdmissions,
      socketOrganizationIds: deniedBrowser.socketOrganizationIds.length,
      headerOrganizationIds: deniedBrowser.headerOrganizationIds.length,
    }
    await run.restoreService(policyTarget)
    activePolicy = null
    await deniedContext.page.reload()
    await expect(deniedContext.page.getByRole('heading', { name: /dashboard/i })).toBeVisible()
    expect(
      await deniedContext.page.evaluate(() => localStorage.getItem('selectedOrganizationId'))
    ).toBe(fixtures.organizations['org-a'].id)
    await waitForOrganizationTransport(
      deniedBrowser,
      beforeRestore,
      fixtures.organizations['org-a'].id
    )
    await expect
      .poll(() =>
        deniedBrowser.headerOrganizationIds
          .slice(beforeRestore.headerOrganizationIds)
          .includes(fixtures.organizations['org-a'].id)
      )
      .toBe(true)
    events = await run.readEvents(beforeRestore.sequence)
    const restored = latestEvent(events, 'org-a')
    expect(restored.namespaceOutcome).toBe('admitted')
    expect(restored.admittedOrganizationId).toBe(fixtures.organizations['org-a'].id)
    expect(
      Object.values(
        redactTransportEvidence(restored, {
          selectedOrganizationId: fixtures.organizations['org-a'].id,
          headerOrganizationId:
            deniedBrowser.headerOrganizationIds.slice(beforeRestore.headerOrganizationIds).at(-1) ??
            null,
          socketOrganizationId:
            deniedBrowser.socketOrganizationIds.slice(beforeRestore.socketOrganizationIds).at(-1) ??
            null,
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

    const report = gatewayReport({
      correlationId: run.correlationId,
      observed: provenance.observed,
      publicRegistrationRequests:
        codeBrowser.registrationRequests + linkBrowser.registrationRequests,
      replacement: {
        logoutFlowCreates: replacementOperations.logoutFlowCreates,
        logoutCompletions: replacementOperations.logoutCompletions,
        selectionSurvived: replacementSelection === fixtures.organizations['org-a'].id,
      },
      organization: [orgAReport, orgBReport],
      policyRevision: policy.revision,
      reconnectAttempts,
      disconnect,
      // The whole run, so every denial the report claims has its event behind it.
      events: await run.readEvents(),
    })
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
