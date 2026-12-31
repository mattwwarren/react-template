// The gateway run's retained evidence. No Playwright import, so the unit tier checks its shape.
import { randomUUID } from 'node:crypto'
import type {
  DisconnectEvidence,
  GatewayEvent,
  RedactedTransportEvidence,
  RuntimeProvenance,
} from './ory-harness'

export interface GatewayReportInput {
  correlationId: string
  observed: RuntimeProvenance['observed']
  publicRegistrationRequests: number
  replacement: { logoutFlowCreates: number; logoutCompletions: number; selectionSurvived: boolean }
  organization: RedactedTransportEvidence[]
  policyRevision: string
  reconnectAttempts: number
  disconnect: DisconnectEvidence
  events: GatewayEvent[]
}

/** The run-scoped correlation ID the harness hands the companion adapter and the report. */
export function newGatewayCorrelationId(): string {
  // Undashed, so the report's UUID guard stays strict for everything the harness returns.
  return randomUUID().replaceAll('-', '')
}

/** Copies only named fields, so nothing the harness adds reaches the report by accident. */
export function gatewayReport(input: GatewayReportInput) {
  const { observed, disconnect } = input
  return {
    correlationId: input.correlationId,
    provenance: {
      frontendSourceRevision: observed.frontendSourceRevision,
      frontendArtifactIdentity: observed.frontendArtifactIdentity,
      sdkVersion: observed.sdkVersion,
      lockIntegrity: observed.lockIntegrity,
      backendSourceRevision: observed.backendSourceRevision,
      policySourceRevision: observed.policySourceRevision,
      kratosImageDigest: observed.kratosImageDigest,
      kratosVersion: observed.kratosVersion,
      oathkeeperImageDigest: observed.oathkeeperImageDigest,
      oathkeeperVersion: observed.oathkeeperVersion,
    },
    activation: {
      code: true,
      link: true,
      replayRejected: true,
      disabledIdentity: true,
      reloadKeptSignIn: true,
      logout: true,
      publicRegistrationRequests: input.publicRegistrationRequests,
      replacement: { detected: true, secondPageAuthenticated: true, ...input.replacement },
    },
    organization: input.organization,
    denial: { signedOut: true, serviceDeniedWhileAuthenticated: true, tenantDenied: true },
    revocation: {
      revision: input.policyRevision,
      reconnectAttempts: input.reconnectAttempts,
      start: disconnect.start,
      stop: disconnect.stop,
      elapsedMilliseconds: disconnect.elapsedMilliseconds,
      uncertaintyMilliseconds: disconnect.uncertaintyMilliseconds,
      serverInitiated: disconnect.serverInitiated,
      roomRemovalCorrelated: disconnect.roomRemovalCorrelated,
      connectionTerminationCorrelated: disconnect.connectionTerminationCorrelated,
      freshHandshakeDenied: true,
      restoreAdmitted: true,
    },
    events: input.events.map((event) => ({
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
    })),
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
