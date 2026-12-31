import { useEffect, useRef } from 'react'

/**
 * Escape closes a non-modal notice. An open menu or nested dialog gets the key first. From
 * anywhere inside a dialog that holds the notice, the notice is taken before that dialog, whose
 * own listener would otherwise close it too.
 */
export function useEscapeToDismiss(
  isOpen: boolean,
  containerRef: { current: HTMLElement | null },
  onDismiss: () => void
): void {
  const dismissRef = useRef(onDismiss)
  dismissRef.current = onDismiss

  useEffect(() => {
    if (!isOpen) return
    // Menus, selects and nested dialogs are portaled out, so their keys are not matched here.
    const isOwnTarget = (event: KeyboardEvent): boolean => {
      const own = containerRef.current
      const layer = own?.closest('[role="dialog"], [role="alertdialog"]') ?? own
      return event.target instanceof Node && layer?.contains(event.target) === true
    }
    const dismiss = (event: KeyboardEvent): void => {
      event.preventDefault()
      dismissRef.current()
    }
    const onOwnEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented && isOwnTarget(event)) dismiss(event)
    }
    const onPageEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented) dismiss(event)
    }
    window.addEventListener('keydown', onOwnEscape, true)
    document.addEventListener('keydown', onPageEscape)
    return () => {
      window.removeEventListener('keydown', onOwnEscape, true)
      document.removeEventListener('keydown', onPageEscape)
    }
  }, [containerRef, isOpen])
}
