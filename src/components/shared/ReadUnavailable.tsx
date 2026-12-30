import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'

/** The parts of a query result this block reads. */
interface ReadState {
  isError: boolean
  error: unknown
  errorUpdateCount: number
  refetch: () => Promise<{ isError: boolean; isSuccess: boolean }>
}

interface ReadUnavailableProps {
  /** What could not be read, e.g. "User data". */
  subject: string
  read: ReadState
  /** Takes focus when a retry succeeds and this block goes away. */
  focusRef: { current: HTMLElement | null }
}

/**
 * A refused or failed read, so it is never presented as zero or empty. It stays mounted while
 * retrying: a query with no data drops back to pending, which would take the button with it.
 */
export function ReadUnavailable({
  subject,
  read,
  focusRef,
}: ReadUnavailableProps): React.ReactElement | null {
  const [retried, setRetried] = useState<{ error: unknown; count: number } | null>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  // Over once the query has counted another failure; a success clears it below.
  const isRetrying = retried !== null && !(read.isError && read.errorUpdateCount > retried.count)

  if (!read.isError && !isRetrying) return null

  async function retry(): Promise<void> {
    if (isRetrying) return
    setRetried({ error: read.error, count: read.errorUpdateCount })
    const result = await read.refetch()
    if (result.isError) return
    if (result.isSuccess && document.activeElement === buttonRef.current) focusRef.current?.focus()
    setRetried(null)
  }

  const error = isRetrying ? retried.error : read.error
  return (
    <div className="flex flex-wrap items-center gap-3">
      {/* Keyed so a repeated failure is announced again. */}
      <p key={read.errorUpdateCount} role="alert" className="text-sm text-destructive-text">
        {subject} unavailable: {error instanceof Error ? error.message : 'Request failed.'}
      </p>
      <Button
        ref={buttonRef}
        variant="outline"
        size="sm"
        className="aria-disabled:opacity-50"
        aria-label={isRetrying ? `Retrying... ${subject}` : `Retry ${subject}`}
        aria-disabled={isRetrying}
        onClick={() => void retry()}
      >
        {isRetrying ? 'Retrying...' : 'Retry'}
      </Button>
    </div>
  )
}
