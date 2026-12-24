import type { RecoveryFlow, Session, SettingsFlow } from '@ory/client-fetch'
import { useCallback, useEffect, useRef } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import {
  compareOryActivationSession,
  createUncachedOryClient,
  isOryRecoverySession,
  type OryActivationBinding,
  type OryActivationOperation,
  parseOryActivationFlow,
  settingsFlowIdentity,
  settingsTransitionFlowId,
} from '@/auth/oryActivation'
import { recheckOrySession } from '@/auth/providers/ory'
import { LoadingSpinner } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { type OryActivationCleanupResult, useOryActivation } from '@/hooks/useOryActivation'
import { oryResponseStatus } from '@/hooks/useOryFlow'
import { clearSelectedOrganization, getSelectedOrganization } from '@/lib/organization'
import { OryForm } from './components/OryForm'

export async function reconcileOryRecovery(
  flowId: string
): Promise<{ kind: 'settings'; flowId: string } | { kind: 'flow'; flow: RecoveryFlow }> {
  const client = await createUncachedOryClient()
  const response = await client.getRecoveryFlowRaw({ id: flowId })
  const flow = parseOryActivationFlow('recovery', await response.raw.json()) as RecoveryFlow
  const session = await client.toSession()
  if (
    flow.state !== 'passed_challenge' ||
    !isOryRecoverySession(session, session.identity?.id ?? null)
  ) {
    return { kind: 'flow', flow }
  }
  const transition = settingsTransitionFlowId(flow, window.location.origin)
  if (transition) return { kind: 'settings', flowId: transition }
  const settingsResponse = await client.createBrowserSettingsFlowRaw({})
  const settings = parseOryActivationFlow(
    'settings',
    await settingsResponse.raw.json()
  ) as SettingsFlow
  if (settingsFlowIdentity(settings) !== session.identity?.id)
    throw new Error('The invitation session did not match the password flow.')
  return { kind: 'settings', flowId: settings.id }
}

async function cleanupOryActivation(
  binding: OryActivationBinding,
  isCurrent: () => boolean
): Promise<OryActivationCleanupResult> {
  try {
    const client = await createUncachedOryClient()
    if (!isCurrent()) return { status: 'superseded' }
    const readSession = async (): Promise<Session | null> => {
      try {
        return await client.toSession()
      } catch (failure) {
        if (oryResponseStatus(failure) === 401) return null
        throw failure
      }
    }
    const first = await readSession()
    if (!isCurrent()) return { status: 'superseded' }
    if (first && compareOryActivationSession(binding, first) !== 'match')
      return { status: 'session-changed' }
    if (first) {
      const logout = await client.createBrowserLogoutFlow()
      if (!isCurrent()) return { status: 'superseded' }
      if (!logout.logout_token)
        return { status: 'failed', message: 'The sign-out flow was incomplete. Retry cleanup.' }
      const beforeCompletion = await readSession()
      if (!isCurrent()) return { status: 'superseded' }
      if (beforeCompletion && compareOryActivationSession(binding, beforeCompletion) !== 'match')
        return { status: 'session-changed' }
      if (beforeCompletion) {
        try {
          await client.updateLogoutFlow({ token: logout.logout_token })
        } catch {
          const afterFailure = await readSession()
          if (!isCurrent()) return { status: 'superseded' }
          if (afterFailure && compareOryActivationSession(binding, afterFailure) !== 'match')
            return { status: 'session-changed' }
          if (afterFailure)
            return { status: 'failed', message: 'Sign-out could not be verified. Retry cleanup.' }
        }
      }
    }

    const ordered = await recheckOrySession()
    if (!isCurrent()) return { status: 'superseded' }
    if (ordered.status === 'authenticated') {
      const current = await readSession()
      if (!isCurrent()) return { status: 'superseded' }
      if (current && compareOryActivationSession(binding, current) !== 'match')
        return { status: 'session-changed' }
      return { status: 'failed', message: 'The invitation session is still active. Retry cleanup.' }
    }
    if (ordered.status !== 'signed-out')
      return {
        status: 'failed',
        message:
          ordered.status === 'failed'
            ? ordered.message
            : 'Sign-out verification changed. Retry cleanup to continue.',
      }
    const finalRead = await readSession()
    if (!isCurrent()) return { status: 'superseded' }
    if (finalRead && compareOryActivationSession(binding, finalRead) !== 'match')
      return { status: 'session-changed' }
    if (finalRead)
      return { status: 'failed', message: 'The invitation session is still active. Retry cleanup.' }
    if (
      binding.organizationId &&
      binding.selectionValid &&
      getSelectedOrganization() === binding.organizationId
    ) {
      clearSelectedOrganization()
    }
    return { status: 'complete' }
  } catch {
    return {
      status: 'failed',
      message: 'Sign-out could not be verified. Retry cleanup to continue.',
    }
  }
}

interface OryActivationPageProps {
  operation: OryActivationOperation
}

export function OryActivationPage({ operation }: OryActivationPageProps): React.ReactElement {
  const location = useLocation()
  return (
    <OryActivationScreen
      key={`${operation}:${location.key}:${location.search}`}
      operation={operation}
    />
  )
}

function OryActivationScreen({ operation }: OryActivationPageProps): React.ReactElement {
  const location = useLocation()
  const navigate = useNavigate()
  const formRef = useRef<HTMLFormElement | null>(null)
  const flowId = new URLSearchParams(location.search).get('flow')
  const navigateToSettings = useCallback(
    async (nextFlowId: string): Promise<void> => {
      const session = await (await createUncachedOryClient()).toSession()
      if (!isOryRecoverySession(session, session.identity?.id ?? null)) {
        throw new Error('The invitation was not verified. Ask the operator for a new invitation.')
      }
      formRef.current?.reset()
      navigate(`/settings?flow=${encodeURIComponent(nextFlowId)}`, { replace: true })
    },
    [navigate]
  )
  const activation = useOryActivation(
    operation,
    flowId,
    formRef,
    (path) => navigate(path, { replace: true }),
    navigateToSettings,
    reconcileOryRecovery,
    cleanupOryActivation
  )

  useEffect(() => {
    const params = new URLSearchParams(location.search)
    let changed = false
    for (const name of ['token', 'recovery_token', 'code']) {
      if (params.has(name)) {
        params.delete(name)
        changed = true
      }
    }
    if (changed) {
      const query = params.toString()
      navigate(`${location.pathname}${query ? `?${query}` : ''}`, {
        replace: true,
        state: location.state,
      })
    }
  }, [location.pathname, location.search, location.state, navigate])

  const title = operation === 'recovery' ? 'Redeem invitation' : 'Set your password'
  const description =
    operation === 'recovery'
      ? 'Enter the recovery code from the invitation issued by your operator.'
      : 'Choose a password for your account.'
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (document.activeElement === document.body) heading.current?.focus()
  })

  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/40 p-4">
      <Card className="flex w-full min-w-0 max-w-md flex-col break-words">
        <CardHeader className="space-y-2 text-center">
          <CardTitle>
            <h1 ref={heading} tabIndex={-1} className="focus:outline-none">
              {activation.phase === 'cleanup' ? 'Finishing invitation setup' : title}
            </h1>
          </CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <p className="sr-only" role="status" aria-live="polite">
          {activation.isLoading
            ? 'Loading invitation details…'
            : activation.isSubmitting
              ? activation.phase === 'cleanup'
                ? 'Ending the temporary invitation session…'
                : 'Working…'
              : activation.phase === 'complete'
                ? 'Invitation setup complete. Sign in with your new password.'
                : ''}
        </p>
        <CardContent className="space-y-5">
          {activation.isLoading ? (
            <div className="flex justify-center" role="status">
              <LoadingSpinner />
              <span className="sr-only">Loading invitation details…</span>
            </div>
          ) : activation.phase === 'session-changed' ? (
            <div className="space-y-4">
              <p className="text-sm text-destructive-text" role="alert">
                {activation.error}
              </p>
              <Link
                className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline"
                to="/login"
              >
                Go to sign in
              </Link>
            </div>
          ) : activation.phase === 'cleanup' ? (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground" role="status">
                {activation.error ?? 'Ending the temporary invitation session.'}
              </p>
              {activation.error && !activation.isSubmitting ? (
                <Button className="min-h-11 w-full" onClick={() => void activation.retryCleanup()}>
                  Retry cleanup
                </Button>
              ) : null}
            </div>
          ) : activation.phase === 'complete' ? (
            <Button asChild className="min-h-11 w-full">
              <Link to="/login">Sign in</Link>
            </Button>
          ) : activation.fatalError ? (
            <div className="space-y-4">
              <p className="text-sm text-destructive-text" role="alert">
                {activation.fatalError}
              </p>
              <Link
                className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline"
                to="/login"
              >
                Return to sign in
              </Link>
            </div>
          ) : activation.flow ? (
            <>
              <OryForm
                flow={activation.flow}
                formRef={formRef}
                isSubmitting={activation.isSubmitting}
                error={activation.error}
                onSubmit={() => void activation.submit()}
              />
              <p className="text-center text-sm text-muted-foreground">
                Need an invitation? Contact your operator.
              </p>
            </>
          ) : (
            <p className="text-sm text-destructive-text" role="alert">
              Use an invitation issued by your operator to continue.
            </p>
          )}
        </CardContent>
      </Card>
    </main>
  )
}

export default OryActivationPage
