import { RetryButton } from './RetryButton'
import { type ReadState, useHeldRetry } from './useHeldRetry'

interface ReadUnavailableProps {
  /** What could not be read, e.g. "User data". */
  subject: string
  read: ReadState
  /** Takes focus when a retry succeeds and this block goes away. */
  focusRef: { current: HTMLElement | null }
}

/** A refused or failed read, so it is never presented as zero or empty. */
export function ReadUnavailable({
  subject,
  read,
  focusRef,
}: ReadUnavailableProps): React.ReactElement | null {
  const retry = useHeldRetry(read, focusRef)

  if (!read.isError && !retry.isRetrying) return null

  return (
    <div className="flex flex-wrap items-center gap-3">
      {/* Keyed so a repeated failure is announced again. */}
      <p key={read.errorUpdateCount} role="alert" className="text-sm text-destructive-text">
        {subject} unavailable:{' '}
        {retry.error instanceof Error ? retry.error.message : 'Request failed.'}
      </p>
      <RetryButton retry={retry} subject={subject} />
    </div>
  )
}
