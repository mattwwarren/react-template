import { Button } from '@/components/ui/button'

interface AccountNoticeProps {
  messages: string[]
  onRetry?: (() => void) | undefined
  isRetrying: boolean
  onDismiss: () => void
}

/** Account messages under the menu. The live region stays mounted so new text is announced. */
export function AccountNotice({
  messages,
  onRetry,
  isRetrying,
  onDismiss,
}: AccountNoticeProps): React.ReactElement {
  const hasMessages = messages.length > 0
  return (
    <div className="absolute right-0 top-full z-50 mt-2 w-72 max-w-[80vw] text-left">
      <div
        className={
          hasMessages
            ? 'space-y-2 rounded-md border bg-popover p-3 text-sm text-popover-foreground shadow-md'
            : undefined
        }
      >
        <div role="status" aria-live="assertive" className="space-y-1 break-words">
          {messages.map((message) => (
            <p key={message}>{message}</p>
          ))}
        </div>
        {onRetry ? (
          <Button variant="outline" size="sm" disabled={isRetrying} onClick={onRetry}>
            {isRetrying ? 'Signing out...' : 'Retry sign out'}
          </Button>
        ) : (
          hasMessages && (
            <Button variant="outline" size="sm" onClick={onDismiss}>
              Dismiss
            </Button>
          )
        )}
      </div>
    </div>
  )
}
