import { useRef } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'

interface DeleteConfirmDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  onConfirm: () => void | Promise<void>
  isPending: boolean
  confirmLabel?: string
  pendingLabel?: string
  cancelLabel?: string
  error?: string | null
  cancelDisabled?: boolean
  returnFocusRef?: { current: HTMLElement | null }
}

export function DeleteConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  onConfirm,
  isPending,
  confirmLabel = 'Delete',
  pendingLabel = 'Deleting...',
  cancelLabel = 'Cancel',
  error = null,
  cancelDisabled = isPending,
  returnFocusRef,
}: DeleteConfirmDialogProps): React.ReactElement {
  // A second click can land before the caller's pending state has rendered.
  const isConfirmingRef = useRef(false)

  async function confirm(): Promise<void> {
    if (isConfirmingRef.current) return
    isConfirmingRef.current = true
    try {
      await onConfirm()
    } finally {
      isConfirmingRef.current = false
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          const target = returnFocusRef?.current
          if (!target) return
          event.preventDefault()
          target.focus()
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
          {error && (
            <p role="alert" aria-live="assertive" className="text-sm text-destructive-text">
              {error}
            </p>
          )}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={cancelDisabled} className="min-h-10 min-w-10">
            {cancelLabel}
          </AlertDialogCancel>
          <AlertDialogAction
            onClick={(event) => {
              event.preventDefault()
              void confirm()
            }}
            disabled={isPending}
            className="min-h-10 min-w-10 bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            {isPending ? pendingLabel : confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
