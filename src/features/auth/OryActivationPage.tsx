import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import type { OryActivationOperation } from '@/auth/oryActivation'
import { ACTIVATION_MANUAL_SIGN_OUT_FORM_FAILURE } from '@/auth/oryActivationMessages'
import { LoadingSpinner } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { type OrySavedPassword, useOryActivation } from '@/hooks/useOryActivation'
import { FOCUS_RING } from './components/focusRing'
import { OryExit } from './components/OryExit'
import { OryForm } from './components/OryForm'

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
      formRef.current?.reset()
      navigate(`/settings?flow=${encodeURIComponent(nextFlowId)}`, { replace: true })
    },
    [navigate]
  )
  const navigateToLogin = useCallback(
    (saved: OrySavedPassword): void => {
      navigate('/login', { replace: true, state: saved ? { passwordSet: saved } : null })
    },
    [navigate]
  )
  const restartSettings = useCallback(
    async (nextFlowId: string): Promise<void> => {
      navigate(`/settings?flow=${encodeURIComponent(nextFlowId)}`, {
        replace: true,
        state: { formReset: true },
      })
    },
    [navigate]
  )
  const activation = useOryActivation(
    operation,
    flowId,
    formRef,
    navigateToLogin,
    navigateToSettings,
    restartSettings,
    location.state?.formReset === true
      ? 'Nothing was changed because the form was out of date. Enter your new password again.'
      : null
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

  const saved = activation.phase === 'form' && activation.isAlreadySaved
  const isTerminal = activation.phase !== 'form' || activation.fatalError !== null
  // A confirmed save still heads the screen when the sign-in then changes.
  const headedSaved = saved || (activation.phase === 'session-changed' && activation.passwordSaved)
  const title = headedSaved
    ? 'Password saved'
    : operation === 'recovery'
      ? 'Redeem invitation'
      : 'Set your password'
  const formDescription =
    operation === 'recovery'
      ? 'Enter the recovery code from the invitation issued by your operator.'
      : 'Choose a password for your account.'
  const description = saved ? 'Your password is set.' : isTerminal ? null : formDescription
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (document.activeElement === document.body) heading.current?.focus()
  })
  const fatalAlert = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (activation.failedReplacementRetries > 0) fatalAlert.current?.focus()
  }, [activation.failedReplacementRetries])
  // Once offered, the retry button stays through its own attempt so it keeps focus.
  const [cleanupRetried, setCleanupRetried] = useState(false)
  const endingSession = activation.phase === 'cleanup' && activation.isSubmitting

  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/40 p-4">
      <Card className="flex w-full min-w-0 max-w-md flex-col break-words">
        <CardHeader className="space-y-2 text-center">
          <CardTitle>
            <h1 ref={heading} tabIndex={-1} className="focus:outline-none">
              {activation.phase === 'cleanup' ? 'Finishing invitation setup' : title}
            </h1>
          </CardTitle>
          {description ? <CardDescription>{description}</CardDescription> : null}
        </CardHeader>
        {/* Mounted while empty so screen readers announce the text when it arrives. */}
        <p
          className={
            saved || endingSession
              ? 'px-6 pb-6 text-center text-sm text-muted-foreground'
              : 'sr-only'
          }
          role="status"
          aria-live="polite"
        >
          {activation.phase === 'cleanup'
            ? endingSession
              ? 'Ending the temporary invitation session…'
              : ''
            : activation.isLoading
              ? 'Loading invitation details…'
              : activation.isSubmitting
                ? saved
                  ? 'Ending the temporary invitation session before sign-in.'
                  : 'Working…'
                : saved
                  ? activation.fatalError
                  : activation.phase === 'complete'
                    ? 'Invitation setup complete. Sign in with your new password.'
                    : ''}
        </p>
        <p
          className={
            activation.phase === 'cleanup'
              ? 'px-6 pb-6 text-center text-sm text-muted-foreground'
              : 'sr-only'
          }
          role="status"
        >
          {activation.phase === 'cleanup' ? (activation.savedNotice ?? '') : ''}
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
                {activation.sessionChangedMessage}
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
              {activation.signOutError ? (
                <p className="text-sm text-destructive-text" role="alert">
                  {activation.signOutError}
                </p>
              ) : null}
              {activation.signOutError || cleanupRetried ? (
                <Button
                  className="min-h-11 w-full aria-disabled:opacity-50"
                  aria-disabled={activation.isSubmitting}
                  onClick={() => {
                    setCleanupRetried(true)
                    void activation.retryCleanup()
                  }}
                >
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
              {saved ? null : (
                <p
                  // A new node re-announces wording that did not change.
                  key={activation.failedReplacementRetries}
                  ref={fatalAlert}
                  className={`text-sm text-destructive-text ${FOCUS_RING}`}
                  role="alert"
                  tabIndex={-1}
                >
                  {activation.fatalError}
                </p>
              )}
              {activation.signOutError ? (
                <p className="text-sm text-destructive-text" role="alert">
                  {activation.signOutError}
                </p>
              ) : null}
              {activation.canRetryLoad ? (
                <Button className="min-h-11 w-full" onClick={activation.retryLoad}>
                  Try again
                </Button>
              ) : null}
              {activation.replacementUnavailable ? (
                <Button
                  className="min-h-11 w-full aria-disabled:opacity-50"
                  aria-disabled={activation.isSubmitting}
                  onClick={() => void activation.retryReplacement()}
                >
                  Retry loading password form
                </Button>
              ) : null}
              <OryExit
                exit={activation.exit}
                isBusy={activation.isSubmitting}
                onEndSession={() => void activation.endSession()}
                onRetry={activation.retryExit}
              />
            </div>
          ) : activation.flow ? (
            <>
              <OryForm
                flow={activation.flow}
                formRef={formRef}
                isSubmitting={activation.isSubmitting}
                error={activation.formError}
                onSubmit={() => void activation.submit()}
              />
              {operation === 'settings' && activation.signOutError ? (
                <p className="text-sm text-destructive-text" role="alert">
                  {ACTIVATION_MANUAL_SIGN_OUT_FORM_FAILURE}
                </p>
              ) : null}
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
