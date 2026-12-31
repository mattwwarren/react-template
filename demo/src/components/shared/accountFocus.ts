import { useLayoutEffect, useRef } from 'react'

// Hands focus from an account control that is about to be replaced to the one replacing it.
// Selecting an organization reloads the document (see App), so the hand-off has to outlive it.
const STORAGE_KEY = 'account-focus-handoff'

export function handOffAccountFocus(): void {
  sessionStorage.setItem(STORAGE_KEY, String(performance.timeOrigin))
}

/** Take handed-off focus on mount, unless the user is already on something. */
export function useAccountFocusHandoff(
  control: { current: HTMLElement | null },
  isReplacement: boolean
): void {
  const takenRef = useRef(false)
  // A layout effect also runs when Suspense shows this tree again, after hiding it dropped focus:
  // the first page loads lazily behind the app's boundary.
  useLayoutEffect(() => {
    if (!isReplacement) return
    const from = sessionStorage.getItem(STORAGE_KEY)
    if (from !== null) {
      takenRef.current = true
      // Kept until a new document reads it: the one that wrote it may still be about to reload.
      if (from !== String(performance.timeOrigin)) sessionStorage.removeItem(STORAGE_KEY)
    }
    if (takenRef.current && document.activeElement === document.body) control.current?.focus()
  }, [control, isReplacement])
}
