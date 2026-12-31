import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useEscapeToDismiss } from './useEscapeToDismiss'

interface AccountNoticeProps {
  messages: string[]
  onRetry?: (() => void) | undefined
  isRetrying: boolean
  /** Take focus back on the retry control if a remount left it on the body. */
  restoreRetryFocus: boolean
  onDismiss: () => void
  onFocusLost: () => void
  /** The account control this notice belongs to. */
  containerRef: { current: HTMLElement | null }
  /** Which edge of the menu the messages line up with, so they stay on screen. */
  align: 'start' | 'end'
}

/**
 * Account messages under the menu. The live region is mounted empty and filled afterwards,
 * so its text is announced even when the whole menu has just been remounted.
 */
export function AccountNotice({
  messages,
  onRetry,
  isRetrying,
  restoreRetryFocus,
  onDismiss,
  onFocusLost,
  containerRef,
  align,
}: AccountNoticeProps): React.ReactElement {
  const [isRegionMounted, setRegionMounted] = useState(false)
  useEffect(() => setRegionMounted(true), [])
  const shown = isRegionMounted ? messages : []
  const retry = isRegionMounted ? onRetry : undefined
  const isOpen = shown.length > 0 || retry !== undefined
  useEscapeToDismiss(isOpen, containerRef, onDismiss)

  const retryNode = useRef<HTMLButtonElement | null>(null)
  const retryRef = useCallback(
    (node: HTMLButtonElement | null) => {
      if (!node) return
      retryNode.current = node
      return () => {
        retryNode.current = null
        if (document.activeElement === node) queueMicrotask(onFocusLost)
      }
    },
    [onFocusLost]
  )

  const hasRetry = retry !== undefined
  useEffect(() => {
    if (hasRetry && restoreRetryFocus && document.activeElement === document.body) {
      retryNode.current?.focus()
    }
  }, [hasRetry, restoreRetryFocus])

  return (
    <div
      className={cn(
        'absolute top-full z-50 mt-2 w-72 max-w-[80vw] text-left',
        align === 'start' ? 'left-0' : 'right-0'
      )}
    >
      <div
        className={
          isOpen
            ? 'space-y-2 rounded-md border bg-popover p-3 text-sm text-popover-foreground shadow-md'
            : undefined
        }
      >
        <div role="status" aria-live="assertive" className="space-y-1 break-words">
          {shown.map((message) => (
            <p key={message}>{message}</p>
          ))}
        </div>
        {isOpen && (
          <div className="flex flex-wrap gap-2">
            {retry && (
              <Button
                ref={retryRef}
                variant="outline"
                size="sm"
                className="aria-disabled:opacity-50"
                aria-disabled={isRetrying}
                onClick={isRetrying ? undefined : retry}
              >
                {isRetrying ? 'Signing out...' : 'Retry sign out'}
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={onDismiss}>
              Dismiss
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}
