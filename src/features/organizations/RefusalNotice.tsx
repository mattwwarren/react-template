import { useEffect, useRef } from 'react'

/**
 * Why access could not be changed, on the view that replaced the detail page. It takes focus,
 * because the control that asked is gone with that page.
 */
export function RefusalNotice({ message }: { message: string }): React.ReactElement {
  const ref = useRef<HTMLParagraphElement>(null)
  useEffect(() => ref.current?.focus(), [])
  return (
    <p
      ref={ref}
      role="alert"
      tabIndex={-1}
      className="rounded-sm text-sm text-destructive-text outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {message}
    </p>
  )
}
