import { RetryButton } from './RetryButton'
import { type ReadState, useHeldRetry } from './useHeldRetry'

interface ReadUnavailableProps {
  /** What could not be read, e.g. "User data". */
  subject: string
  read: ReadState
  /** Data from an earlier read is on screen: the failure is worded as stale, not missing. */
  isShowingData: boolean
  /** Takes focus when a retry succeeds and this block goes away. */
  focusRef: { current: HTMLElement | null }
}

/** A refused or failed read, so it is never presented as zero, empty or current. */
export function ReadUnavailable({
  subject,
  read,
  isShowingData,
  focusRef,
}: ReadUnavailableProps): React.ReactElement | null {
  const retry = useHeldRetry(read, focusRef)

  if (!read.isError && !retry.isRetrying) return null

  return (
    <div className="flex flex-wrap items-center gap-3">
      {/* Keyed so a repeated failure is announced again. */}
      <p key={read.errorUpdateCount} role="alert" className="text-sm text-destructive-text">
        {subject} {isShowingData ? 'could not be refreshed; showing earlier data' : 'unavailable'}:{' '}
        {retry.error instanceof Error ? retry.error.message : 'Request failed.'}
      </p>
      <RetryButton retry={retry} subject={subject} />
    </div>
  )
}
