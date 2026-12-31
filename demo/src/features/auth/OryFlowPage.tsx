import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { isLocalOryRegistrationEnabled } from '@/auth/oryConfig'
import { ORY_EARLIER_PASSWORD_SAVED, type OryFlowMode } from '@/auth/oryForm'
import { type OrySessionCheckOutcome, recheckOrySession } from '@/auth/providers/ory'
import { useAuth } from '@/auth/useAuth'
import { LoadingSpinner } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { type OryFlowFormHandle, useOryFlow } from '@/hooks/useOryFlow'
import { cn } from '@/lib/utils'
import { OryForm } from './components/OryForm'

interface OryFlowPageProps {
  mode: OryFlowMode
}

interface ReturnLocation {
  pathname?: unknown
  search?: unknown
  hash?: unknown
}

function safeReturnTo(state: unknown): string {
  if (typeof state !== 'object' || state === null || !('from' in state)) return '/'
  const from = state.from
  if (typeof from !== 'object' || from === null) return '/'
  const location = from as ReturnLocation
  const pathname = location.pathname
  const search = location.search
  const hash = location.hash
  if (
    typeof pathname !== 'string' ||
    !pathname.startsWith('/') ||
    pathname.startsWith('//') ||
    pathname.includes('\\') ||
    (typeof search === 'string' && search && !search.startsWith('?')) ||
    (typeof hash === 'string' && hash && !hash.startsWith('#'))
  ) {
    return '/'
  }
  return (
    pathname + (typeof search === 'string' ? search : '') + (typeof hash === 'string' ? hash : '')
  )
}

/** A new mode, history entry or `?flow=` starts a fresh screen, so no state carries over. */
export function OryFlowPage({ mode }: OryFlowPageProps): React.ReactElement {
  const location = useLocation()
  return <OryFlowScreen key={`${mode}:${location.key}:${location.search}`} mode={mode} />
}

function OryFlowScreen({ mode }: OryFlowPageProps): React.ReactElement {
  const location = useLocation()
  const formRef = useRef<HTMLFormElement | null>(null) as OryFlowFormHandle
  const flowId = new URLSearchParams(location.search).get('flow')
  const { isAuthenticated, isLoading: isCheckingSession, error: authError } = useAuth()
  const [initialCheckState, setInitialCheckState] = useState<'pending' | 'ready' | 'failed'>(
    'pending'
  )
  const [initialCheckError, setInitialCheckError] = useState<string | null>(null)
  const initialCheckResolved = useRef(false)
  const [verifying, setVerifying] = useState(false)
  const verifySession = useCallback(async () => {
    setVerifying(true)
    try {
      return await recheckOrySession()
    } finally {
      setVerifying(false)
    }
  }, [])
  const flow = useOryFlow(
    mode,
    flowId,
    formRef,
    initialCheckState === 'ready' && !isAuthenticated,
    verifySession
  )
  const mounted = useRef(false)
  const [complete, setComplete] = useState(false)
  const [completeMessage, setCompleteMessage] = useState<string | null>(null)
  const [verificationFailed, setVerificationFailed] = useState(false)
  // A retry that finds no session then has Kratos's own errors to show.
  const rejectionKept = useRef(false)
  const inFlight = useRef(false)
  const [busy, setBusy] = useState(false)
  // Kratos refused a flow for a session that the check then could not find.
  const [sessionLost, setSessionLost] = useState(false)
  const sessionExists = flow.sessionExists

  useEffect(() => {
    if (isCheckingSession || initialCheckResolved.current) return
    initialCheckResolved.current = true
    setInitialCheckState(authError ? 'failed' : 'ready')
    setInitialCheckError(authError)
  }, [authError, isCheckingSession])

  // Late submit and session results from a replaced screen are dropped.
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const settleExistingSession = useCallback((session: OrySessionCheckOutcome): void => {
    // Authenticated redirects on render; a superseded check belongs to whoever replaced it.
    if (session.status === 'authenticated' || session.status === 'superseded') return
    setVerificationFailed(session.status === 'failed')
    setSessionLost(session.status === 'signed-out')
    setCompleteMessage(session.status === 'failed' ? session.message : null)
  }, [])

  useEffect(() => {
    if (!sessionExists) return
    void verifySession().then((session) => {
      if (mounted.current) settleExistingSession(session)
    })
  }, [sessionExists, verifySession, settleExistingSession])

  /** One write or session check at a time: the ref blocks re-entry, the state shows it. */
  async function exclusively(task: () => Promise<void>): Promise<void> {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    await task()
    inFlight.current = false
    setBusy(false)
  }

  async function finishSubmission(): Promise<void> {
    setCompleteMessage(null)
    rejectionKept.current = false
    const result = await flow.submit()
    if (!mounted.current) return
    if (result.status === 'session-verified' || result.status === 'superseded') return
    if (result.status === 'verification-failed') {
      rejectionKept.current = result.rejectionKept
      setVerificationFailed(true)
      setCompleteMessage(result.message)
      return
    }
    if (result.status === 'unknown') {
      // An authenticated answer redirects on render.
      await verifySession()
      return
    }
    if (result.status !== 'submitted') return

    const session = await verifySession()
    if (mounted.current) settleSubmission(session)
  }

  /** What a session check after a write means, on the first attempt and on every retry. */
  function settleSubmission(session: OrySessionCheckOutcome): void {
    // Authenticated redirects on render; a superseded check belongs to whoever replaced it.
    if (session.status === 'authenticated' || session.status === 'superseded') return
    setVerificationFailed(session.status === 'failed')
    if (session.status === 'failed') {
      setCompleteMessage(session.message)
    } else if (mode === 'registration') {
      setComplete(true)
      setCompleteMessage('Account created. Sign in to continue.')
    } else if (!rejectionKept.current) {
      setCompleteMessage('Your sign-in could not be confirmed. Try again.')
    }
  }

  async function retryVerification(): Promise<void> {
    // Removing the alert first makes a repeated failure announce again.
    setCompleteMessage(null)
    const session = await verifySession()
    if (!mounted.current) return
    if (sessionExists) settleExistingSession(session)
    else settleSubmission(session)
  }

  async function retryInitialVerification(): Promise<void> {
    setVerifying(true)
    setInitialCheckError(null)
    try {
      const session = await recheckOrySession()
      if (!mounted.current || session.status === 'superseded') return
      if (session.status === 'failed') {
        setInitialCheckState('failed')
        setInitialCheckError(session.message)
      } else {
        setInitialCheckState('ready')
      }
    } finally {
      setVerifying(false)
    }
  }

  function startOver(): void {
    setSessionLost(false)
    flow.restart()
  }

  const title = mode === 'login' ? 'Sign in' : 'Create account'
  const startLabel = mode === 'login' ? 'sign in' : 'registration'
  const otherPath = mode === 'login' ? '/registration' : '/login'
  const otherLabel = mode === 'login' ? 'Create account' : 'Sign in'
  const otherText = mode === 'login' ? 'New to this app?' : 'Already have an account?'

  const isLoading =
    initialCheckState === 'pending' || (initialCheckState === 'ready' && flow.isLoading)
  const view = isLoading
    ? 'loading'
    : complete
      ? 'complete'
      : flow.unknownOutcome
        ? 'unknown'
        : initialCheckState === 'failed'
          ? 'initial-verification-failed'
          : flow.fatalError
            ? 'fatal'
            : verificationFailed
              ? 'unverified'
              : sessionLost
                ? 'session-lost'
                : sessionExists
                  ? 'checking'
                  : 'form'
  const headingRef = useRef<HTMLHeadingElement>(null)

  // A swapped view unmounts the focused control; keep focus off the body.
  useEffect(() => {
    if (view && document.activeElement === document.body) headingRef.current?.focus()
  }, [view])

  if (isAuthenticated) return <Navigate to={safeReturnTo(location.state)} replace />

  // Activation passes a flag, never wording, so only this fixed sentence can be shown.
  const saved = mode === 'login' ? location.state?.passwordSet : undefined
  const passwordNotice =
    saved === 'earlier'
      ? `${ORY_EARLIER_PASSWORD_SAVED} Sign in with the earlier password.`
      : saved === 'current'
        ? 'Password set. Sign in with your new password.'
        : null
  const progressText = isLoading
    ? `Loading ${mode === 'login' ? 'sign-in' : 'registration'} options…`
    : verifying
      ? 'Checking your session…'
      : completeMessage && complete
        ? completeMessage
        : busy
          ? mode === 'login'
            ? 'Signing in…'
            : 'Creating your account…'
          : null
  const statusText = progressText ?? passwordNotice

  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/40 p-4">
      <Card className="flex w-full min-w-0 max-w-md flex-col break-words">
        <CardHeader className="space-y-2 text-center">
          <CardTitle>
            <h1 ref={headingRef} tabIndex={-1} className="focus:outline-none">
              {complete ? 'Account created' : title}
            </h1>
          </CardTitle>
          {complete ? null : (
            <CardDescription>
              Continue with your {mode === 'login' ? 'account' : 'new account'}.
            </CardDescription>
          )}
        </CardHeader>
        {/* Mounted while empty so screen readers announce the text when it arrives. Progress is
            drawn under the content; the outcome message is drawn above its action. */}
        <p
          className={cn(
            !statusText && 'sr-only',
            statusText && 'px-6 pb-6 text-center text-sm text-muted-foreground',
            !complete && !(passwordNotice && !progressText) && 'order-last'
          )}
          role="status"
        >
          {statusText}
        </p>
        <CardContent className="space-y-5">
          {view === 'loading' || view === 'checking' ? (
            <div className="flex justify-center">
              <LoadingSpinner />
            </div>
          ) : complete ? (
            <Button asChild className="min-h-11 w-full">
              <Link to="/login" state={location.state}>
                Sign in
              </Link>
            </Button>
          ) : initialCheckState === 'failed' ? (
            <div className="space-y-4">
              {/* Removed while retrying, so an identical failure is announced again. */}
              {initialCheckError ? (
                <p className="text-sm text-destructive-text" role="alert">
                  {initialCheckError}
                </p>
              ) : null}
              <Button
                className="min-h-11 w-full aria-disabled:opacity-50"
                aria-disabled={busy || verifying}
                onClick={() => void exclusively(retryInitialVerification)}
              >
                Retry verification
              </Button>
            </div>
          ) : flow.unknownOutcome ? (
            <div className="space-y-4">
              <p className="text-sm text-destructive-text" role="alert">
                {flow.submitError}
              </p>
              <Link
                className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline"
                to="/login"
                state={location.state}
              >
                Sign in to check
              </Link>
            </div>
          ) : flow.fatalError ? (
            <div className="space-y-4">
              <p className="text-sm text-destructive-text" role="alert">
                {flow.fatalError}
              </p>
              <Button className="min-h-11 w-full" onClick={flow.restart}>
                Start a new {startLabel}
              </Button>
            </div>
          ) : view === 'session-lost' ? (
            <div className="space-y-4">
              <p className="text-sm text-destructive-text" role="alert">
                Your session could not be confirmed. Start again to continue.
              </p>
              <Button className="min-h-11 w-full" onClick={startOver}>
                Start a new {startLabel}
              </Button>
            </div>
          ) : verificationFailed ? (
            <div className="space-y-4">
              {completeMessage ? (
                <p className="text-sm text-destructive-text" role="alert">
                  {completeMessage}
                </p>
              ) : null}
              <Button
                className="min-h-11 w-full aria-disabled:opacity-50"
                aria-disabled={busy}
                onClick={() => void exclusively(retryVerification)}
              >
                Retry verification
              </Button>
            </div>
          ) : flow.flow ? (
            <>
              <OryForm
                flow={flow.flow}
                formRef={formRef}
                isSubmitting={busy}
                error={flow.submitError}
                onSubmit={() => void exclusively(finishSubmission)}
              />
              {mode === 'registration' || isLocalOryRegistrationEnabled() ? (
                <p className="text-center text-sm text-muted-foreground">
                  {otherText}{' '}
                  <Link
                    className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4"
                    to={otherPath}
                    state={location.state}
                  >
                    {otherLabel}
                  </Link>
                </p>
              ) : null}
            </>
          ) : null}
          {completeMessage && !complete && !verificationFailed ? (
            <p className="text-sm text-destructive-text" role="alert">
              {completeMessage}
            </p>
          ) : null}
        </CardContent>
      </Card>
    </main>
  )
}

export default OryFlowPage
