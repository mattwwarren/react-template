import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'

interface OryExitProps {
  exit: 'end-recovery-session' | 'sign-in' | 'session-changed' | 'unknown' | null
  isBusy: boolean
  onEndSession: () => void
  onRetry: () => void
}

function exitStatus(exit: OryExitProps['exit']): string {
  if (exit === null) return 'Checking your sign-in…'
  return exit === 'unknown' ? 'We could not check whether you are still signed in.' : ''
}

function ExitControl({
  exit,
  isBusy,
  onEndSession,
  onRetry,
}: OryExitProps): React.ReactElement | null {
  if (exit === 'sign-in') {
    return (
      <Link
        className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline"
        to="/login"
      >
        Return to sign in
      </Link>
    )
  }
  if (exit === 'end-recovery-session') {
    return (
      // aria-disabled, not disabled: a failed sign-out must leave focus where it was.
      <Button
        className="min-h-11 w-full aria-disabled:opacity-50"
        aria-disabled={isBusy}
        onClick={onEndSession}
      >
        Sign out and go to sign in
      </Button>
    )
  }
  if (exit === 'unknown') {
    return (
      <Button className="min-h-11 w-full" variant="outline" onClick={onRetry}>
        Check again
      </Button>
    )
  }
  return null
}

/** The way out of a dead activation screen; it never leads into the app on a recovery session. */
export function OryExit(props: OryExitProps): React.ReactElement {
  const status = exitStatus(props.exit)
  return (
    <div className="space-y-3">
      {/* One region for every state, so a repeated failure is announced again. */}
      <p className={status ? 'text-sm text-muted-foreground' : 'sr-only'} role="status">
        {status}
      </p>
      <ExitControl {...props} />
    </div>
  )
}
