import { useEffect, useRef, useState } from 'react'

/** The parts of a query result a retry reads. */
export interface ReadState {
  isError: boolean
  isFetching: boolean
  error: unknown
  errorUpdateCount: number
  refetch: () => Promise<{ isSuccess: boolean }>
}

export interface HeldRetry {
  /** The failed view stays up, with its retry control, while this is true. */
  isRetrying: boolean
  /** The failure being retried: the query drops its own while it has no data. */
  error: unknown
  buttonRef: React.RefObject<HTMLButtonElement | null>
  run: () => Promise<void>
}

/**
 * A retry whose failed view stays mounted while it runs: a query with no data drops back to
 * pending, which would take the focused button with it. A success moves focus to `focusRef`.
 */
export function useHeldRetry(
  read: ReadState,
  focusRef: { current: HTMLElement | null }
): HeldRetry {
  const [retried, setRetried] = useState<{ error: unknown; isSettled: boolean } | null>(null)
  const [isFocusDue, setFocusDue] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  // Read on every render, so the query reports its changes. A settled refetch can still be
  // fetching here: a newer one superseded it, or this render has not seen its outcome.
  const { isFetching } = read
  const isRetrying = retried !== null && (!retried.isSettled || isFetching)
  // Forgotten once over, or the next fetch would bring the old failure back.
  if (retried !== null && !isRetrying) setRetried(null)

  // After the commit, because the target can arrive with the view that replaces the failed one.
  useEffect(() => {
    if (!isFocusDue || isRetrying) return
    focusRef.current?.focus()
    setFocusDue(false)
  }, [focusRef, isFocusDue, isRetrying])

  async function run(): Promise<void> {
    if (isRetrying) return
    setRetried({ error: read.error, isSettled: false })
    const result = await read.refetch()
    if (result.isSuccess && document.activeElement === buttonRef.current) setFocusDue(true)
    setRetried((current) => current && { ...current, isSettled: true })
  }

  return { isRetrying, error: isRetrying ? retried.error : read.error, buttonRef, run }
}
