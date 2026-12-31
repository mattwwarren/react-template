import { Button } from '@/components/ui/button'
import type { HeldRetry } from './useHeldRetry'

/** The retry control of a failed read. It is inert, not disabled, so it keeps focus. */
export function RetryButton({
  retry,
  subject,
}: {
  retry: HeldRetry
  /** Names what is retried where a page can hold more than one of these. */
  subject?: string
}): React.ReactElement {
  const { isRetrying, buttonRef, run } = retry
  const label = isRetrying ? 'Retrying...' : 'Retry'
  return (
    <Button
      ref={buttonRef}
      variant="outline"
      size="sm"
      className="aria-disabled:opacity-50"
      aria-label={subject ? `${label} ${subject}` : undefined}
      aria-disabled={isRetrying}
      onClick={() => void run()}
    >
      {label}
    </Button>
  )
}
