import { Button } from '@/components/ui/button'

interface ReadUnavailableProps {
  /** What could not be read, e.g. "User data". */
  subject: string
  error: unknown
  onRetry: () => void
}

/** A refused or failed read, so it is never presented as zero or empty. */
export function ReadUnavailable({
  subject,
  error,
  onRetry,
}: ReadUnavailableProps): React.ReactElement {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <p role="alert" className="text-sm text-destructive-text">
        {subject} unavailable: {error instanceof Error ? error.message : 'Request failed.'}
      </p>
      <Button variant="outline" size="sm" aria-label={`Retry ${subject}`} onClick={onRetry}>
        Retry
      </Button>
    </div>
  )
}
