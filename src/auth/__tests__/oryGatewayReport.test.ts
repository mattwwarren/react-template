import { describe, expect, it } from 'vitest'
import {
  assertRedactedReport,
  gatewayReport,
  newGatewayCorrelationId,
} from '../../../tests/integration/ory-report'

const observed = {
  frontendSourceRevision: 'a'.repeat(40),
  frontendArtifactIdentity: `sha256:${'b'.repeat(64)}`,
  sdkVersion: '1.22.66',
  lockIntegrity: 'sha512-synthetic',
  backendSourceRevision: 'c'.repeat(40),
  backendImageDigest: `sha256:${'d'.repeat(64)}`,
  policySourceRevision: 'e'.repeat(40),
  policyImageDigest: `sha256:${'f'.repeat(64)}`,
  kratosImageDigest: `sha256:${'1'.repeat(64)}`,
  kratosVersion: 'v26.2.0',
  oathkeeperImageDigest: `sha256:${'2'.repeat(64)}`,
  oathkeeperVersion: 'v26.2.0',
}

describe('gateway evidence report', () => {
  it('passes its own redaction guard with every field filled', () => {
    const report = gatewayReport({
      correlationId: newGatewayCorrelationId(),
      observed,
      publicRegistrationRequests: 0,
      replacement: { logoutFlowCreates: 0, logoutCompletions: 0, selectionSurvived: true },
      organization: [],
      policyRevision: 'synthetic-revision',
      reconnectAttempts: 2,
      disconnect: {
        revision: 'synthetic-revision',
        timeline: 'monotonic',
        start: 0,
        stop: 1,
        elapsedMilliseconds: 1,
        uncertaintyMilliseconds: 0,
        serverInitiated: true,
        roomRemovalCorrelated: true,
        connectionTerminationCorrelated: true,
      },
      events: [
        {
          sequence: 1,
          serviceAlias: 'service',
          organizationAlias: 'org-a',
          connectionAlias: 'connection',
          replicaAlias: 'replica',
          httpStatus: 200,
          upgradeStatus: 101,
          namespaceOutcome: 'admitted',
          policyDecisionClass: 'allow',
          eventDelivery: 'delivered',
          admittedOrganizationId: 'never-copied',
        },
      ],
    })

    expect(() => assertRedactedReport(report)).not.toThrow()
    expect(JSON.stringify(report)).not.toContain('never-copied')
    expect(report.revocation).toMatchObject({ start: 0, stop: 1 })
  })

  it('still refuses a prohibited field name', () => {
    expect(() => assertRedactedReport({ cookieRestored: true })).toThrow(/prohibited field/)
  })
})
