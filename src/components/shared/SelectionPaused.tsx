import { useEffect, useState } from 'react'

export const SELECTION_PAUSED =
  'Organization selection is paused until the account disable is finished.'

/** Says why an organization cannot be picked. Mounted empty, then filled, so it is announced. */
export function SelectionPaused(): React.ReactElement {
  const [isMounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  return (
    <p role="status" className="text-sm text-muted-foreground empty:sr-only">
      {isMounted ? SELECTION_PAUSED : null}
    </p>
  )
}
