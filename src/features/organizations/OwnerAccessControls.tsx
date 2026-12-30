import { useEffect, useMemo, useRef, useState } from 'react'
import type { Organization } from '@/api/types'
import { DeleteConfirmDialog } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { useDisableOrganization, useEnableOrganization, useToast } from '@/hooks'

interface OwnerAccessControlsProps {
  organization: Organization
  /** Authority is being re-read: the actions stay in place but do nothing. */
  isRefreshing: boolean
  /** Focus lands here when no access action replaces the one that ran. */
  headingRef: { current: HTMLElement | null }
  announce: (message: string) => void
  /** A refused disable can clear the selection and unmount this control. */
  onRefused: (message: string) => void
}

export function OwnerAccessControls({
  organization,
  isRefreshing,
  headingRef,
  announce,
  onRefused,
}: OwnerAccessControlsProps): React.ReactElement {
  const disableMutation = useDisableOrganization()
  const enableMutation = useEnableOrganization()
  const toast = useToast()
  const [isDisableOpen, setIsDisableOpen] = useState(false)
  /** The `enabled` value whose replacement action should take focus. */
  const [focusWhenEnabled, setFocusWhenEnabled] = useState<boolean | null>(null)
  const disableRef = useRef<HTMLButtonElement>(null)
  const enableRef = useRef<HTMLButtonElement>(null)
  const actionRef = useMemo(
    () => ({
      get current(): HTMLElement | null {
        return enableRef.current ?? disableRef.current ?? headingRef.current
      },
    }),
    [headingRef]
  )

  const { id, name, enabled } = organization
  const isOwner = organization.caller_role === 'owner'
  const isEnablePending = isRefreshing || enableMutation.isPending

  useEffect(() => {
    // The page's own successful disable is not a loss of access.
    if (!isDisableOpen || disableMutation.isPending || disableMutation.isSuccess) return
    if (isOwner && enabled) return
    setIsDisableOpen(false)
    announce(
      disableMutation.error?.message ??
        'Organization owner access changed. Check current permissions.'
    )
  }, [announce, disableMutation, enabled, isDisableOpen, isOwner])

  useEffect(() => {
    if (focusWhenEnabled === null || enabled !== focusWhenEnabled) return
    actionRef.current?.focus()
    setFocusWhenEnabled(null)
  }, [actionRef, enabled, focusWhenEnabled])

  function openConfirmation(): void {
    if (isRefreshing) return
    disableMutation.reset()
    setIsDisableOpen(true)
  }

  async function handleDisable(): Promise<void> {
    try {
      await disableMutation.mutateAsync(id)
      setIsDisableOpen(false)
      setFocusWhenEnabled(false)
      announce(`${name} disabled.`)
      toast.success('Organization disabled')
    } catch (error) {
      // Shown inline while the confirmation is open, and by the toast and page if it is not.
      const message = error instanceof Error ? error.message : 'Could not disable organization'
      toast.error(message)
      onRefused(message)
    }
  }

  async function handleEnable(): Promise<void> {
    if (isEnablePending) return
    announce('')
    try {
      await enableMutation.mutateAsync(id)
      setFocusWhenEnabled(true)
      announce(`${name} re-enabled.`)
      toast.success('Organization re-enabled')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not re-enable organization')
    }
  }

  return (
    <>
      {isOwner && enabled && (
        <Button
          ref={disableRef}
          variant="destructive"
          className="aria-disabled:opacity-50"
          aria-disabled={isRefreshing}
          onClick={openConfirmation}
        >
          Disable organization
        </Button>
      )}
      {isOwner && !enabled && (
        <Button
          ref={enableRef}
          className="aria-disabled:opacity-50"
          aria-disabled={isEnablePending}
          onClick={() => void handleEnable()}
        >
          {enableMutation.isPending ? 'Re-enabling...' : 'Re-enable organization'}
        </Button>
      )}
      <DeleteConfirmDialog
        open={isDisableOpen}
        onOpenChange={setIsDisableOpen}
        title="Disable organization"
        description={`Disabling ${name} will prevent members from accessing its resources. Data and memberships will be kept. Enabled owners can still find and re-enable the organization.`}
        confirmLabel="Disable organization"
        pendingLabel="Disabling..."
        onConfirm={handleDisable}
        isPending={disableMutation.isPending}
        error={disableMutation.error?.message ?? null}
        returnFocusRef={actionRef}
      />
    </>
  )
}
