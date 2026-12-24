import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'

interface OryExitProps {
  exit: 'end-recovery-session' | 'sign-in' | 'session-changed' | 'unknown' | null
  isBusy: boolean
  onEndSession: () => void
  onRetry: () => void
}

/** The way out of a dead activation screen; it never leads into the app on a recovery session. */
export function OryExit({ exit, isBusy, onEndSession, onRetry }: OryExitProps): React.ReactElement {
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
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground" role="status">
          We could not check whether you are still signed in.
        </p>
        <Button className="min-h-11 w-full" variant="outline" onClick={onRetry}>
          Check again
        </Button>
      </div>
    )
  }
  return (
    <p className="text-sm text-muted-foreground" role="status">
      Checking your sign-in…
    </p>
  )
}
