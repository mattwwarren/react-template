import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Organization } from '@/api/types'
import { DeleteConfirmDialog } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { useDisableOrganization, useEnableOrganization, useToast } from '@/hooks'

interface OwnerAccessControlsProps {
  organization: Organization
  /** Authority is being re-read: the actions stay in place but do nothing. */
  isRefreshing: boolean
  /** The last authority read failed: the actions are inert and no confirmation stays open. */
  isUnverified: boolean
  /** The API denied the authority read: there is no role to offer an action on. */
  isDenied: boolean
  /** Focus lands here when no access action replaces the one that ran. */
  headingRef: { current: HTMLElement | null }
  announce: (message: string) => void
  /** A refused action can clear the selection and unmount this control. Empty clears it. */
  onRefusal: (message: string) => void
}

export function OwnerAccessControls({
  organization,
  isRefreshing,
  isUnverified,
  isDenied,
  headingRef,
  announce,
  onRefusal,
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
  // Withdrawn a commit after the denial, so focus can leave an action that still exists.
  const [isWithheld, setWithheld] = useState(isDenied)
  useLayoutEffect(() => {
    const focused = document.activeElement
    if (isDenied && (focused === disableRef.current || focused === enableRef.current)) {
      headingRef.current?.focus()
    }
    setWithheld(isDenied)
  }, [isDenied, headingRef])
  const isOwner = organization.caller_role === 'owner'
  const isInert = isRefreshing || isUnverified
  const isEnablePending = isInert || enableMutation.isPending

  useEffect(() => {
    // The page's own successful disable is not a loss of access.
    if (!isDisableOpen || disableMutation.isPending || disableMutation.isSuccess) return
    if (isOwner && enabled && !isUnverified) return
    setIsDisableOpen(false)
    // A failed read alone is not a change of access, and the page reports it itself.
    const changed =
      isOwner && enabled
        ? undefined
        : 'Organization owner access changed. Check current permissions.'
    const reason = disableMutation.error?.message ?? changed
    if (reason) announce(reason)
  }, [announce, disableMutation, enabled, isDisableOpen, isOwner, isUnverified])

  useEffect(() => {
    if (focusWhenEnabled === null || enabled !== focusWhenEnabled) return
    actionRef.current?.focus()
    setFocusWhenEnabled(null)
  }, [actionRef, enabled, focusWhenEnabled])

  function openConfirmation(): void {
    if (isInert) return
    onRefusal('')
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
      onRefusal(message)
    }
  }

  async function handleEnable(): Promise<void> {
    if (isEnablePending) return
    announce('')
    onRefusal('')
    try {
      await enableMutation.mutateAsync(id)
      setFocusWhenEnabled(true)
      announce(`${name} re-enabled.`)
      toast.success('Organization re-enabled')
    } catch (error) {
      // A refusal that costs the selection unmounts this control, so the page keeps the reason.
      const message = error instanceof Error ? error.message : 'Could not re-enable organization'
      toast.error(message)
      onRefusal(message)
    }
  }

  return (
    <>
      {!isWithheld && isOwner && enabled && (
        <Button
          ref={disableRef}
          variant="destructive"
          className="aria-disabled:opacity-50"
          aria-disabled={isInert}
          onClick={openConfirmation}
        >
          Disable organization
        </Button>
      )}
      {!isWithheld && isOwner && !enabled && (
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
