import { type Ref, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '@/auth'
import { useIsDisableInProgress, useIsDisableUnsettled } from '@/auth/reloadGuard'
import { LoadingSpinner, UserMenu } from '@/components/shared'
import { handOffAccountFocus } from '@/components/shared/accountFocus'
import { RetryButton } from '@/components/shared/RetryButton'
import { SelectionPaused } from '@/components/shared/SelectionPaused'
import { type HeldRetry, useHeldRetry } from '@/components/shared/useHeldRetry'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useOrganizationDiscovery } from '@/hooks/useOrganizations'
import { cn } from '@/lib/utils'
import { WelcomePage } from './WelcomePage'

interface OrganizationPickerProps {
  /** Callback when org selected - MUST be memoized with useCallback */
  onSelect: (orgId: string) => void
  /** Optional logout callback */
  onLogout?: () => void
}

/** A retry can land here once the organizations arrive, so it takes focus. */
const FOCUS_TARGET = 'rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring'

// Centralized loading component (review fix #7)
function CenteredLoading({
  message,
  ref,
  isWaiting = false,
}: {
  message?: string
  ref?: Ref<HTMLDivElement>
  /** Nothing is loading: the person has something to do first. */
  isWaiting?: boolean
}) {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <div ref={ref} tabIndex={-1} className={cn('text-center', FOCUS_TARGET)}>
        {!isWaiting && <LoadingSpinner />}
        {message && <p className="mt-4 text-sm text-muted-foreground">{message}</p>}
      </div>
    </div>
  )
}

// Error display component (review fix #2)
function ErrorDisplay({ retry, failureCount }: { retry: HeldRetry; failureCount: number }) {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <div className="space-y-4 text-center">
        {/* Keyed so a repeated failure is announced again. */}
        <div key={failureCount} role="alert" className="space-y-4">
          <p className="text-destructive-text">Failed to load organizations</p>
          <p className="text-sm text-muted-foreground">
            {retry.error instanceof Error ? retry.error.message : 'Request failed.'}
          </p>
        </div>
        <RetryButton retry={retry} />
      </div>
    </div>
  )
}

/**
 * Modal for organization selection after login.
 * Handles 0, 1, and multiple organization scenarios.
 */
export function OrganizationPicker({
  onSelect,
  onLogout,
}: OrganizationPickerProps): React.ReactElement {
  const auth = useAuth()
  const navigate = useNavigate()
  const autoSelectedRef = useRef(false)
  const isDisableInProgress = useIsDisableInProgress()
  const isDisableUnsettled = useIsDisableUnsettled()
  const wasAuthenticatedRef = useRef(false)
  const [selectedOrgId, setSelectedOrgId] = useState<string>('')
  const discovery = useOrganizationDiscovery()
  const { data: organizations, isLoading, isError } = discovery
  // The select needs no ref: the dialog focuses it as it opens.
  const targetRef = useRef<HTMLDivElement>(null)
  const retry = useHeldRetry(discovery, targetRef)
  const lostAccountFocusRef = useRef(false)

  // The welcome page replaces the account control: its title is where focus goes if it was there.
  useEffect(() => {
    if (!lostAccountFocusRef.current) return
    lostAccountFocusRef.current = false
    if (document.activeElement === document.body) targetRef.current?.focus()
  })

  useEffect(() => {
    if (auth.isAuthenticated) {
      wasAuthenticatedRef.current = true
      return
    }
    if (wasAuthenticatedRef.current && !auth.isLoading) navigate('/login', { replace: true })
  }, [auth.isAuthenticated, auth.isLoading, navigate])

  useEffect(() => {
    const firstOrg = organizations?.[0]
    if (firstOrg?.enabled && organizations?.length === 1 && !autoSelectedRef.current) {
      // Selecting reloads the page, which would lose an account confirmation or its outcome.
      if (isDisableUnsettled) return
      autoSelectedRef.current = true
      // Selecting leaves this page: the header's account control takes over any focus held here.
      if (document.activeElement !== document.body) handOffAccountFocus()
      onSelect(firstOrg.id)
    }
  }, [organizations, onSelect, isDisableUnsettled])

  // Checked first: while a retry runs, the query is back to pending and must not replace this.
  if (retry.isRetrying || isError) {
    return (
      <>
        <AccountControl lostFocusRef={lostAccountFocusRef} />
        <ErrorDisplay retry={retry} failureCount={discovery.errorUpdateCount} />
      </>
    )
  }

  if (isLoading) {
    return (
      <>
        <AccountControl lostFocusRef={lostAccountFocusRef} />
        <CenteredLoading message="Loading organizations..." />
      </>
    )
  }

  if (!organizations || organizations.length === 0) {
    return <WelcomePage titleRef={targetRef} />
  }

  if (organizations.length === 1 && organizations[0]?.enabled) {
    const { name } = organizations[0]
    // Only an unread message is left: nothing loads until it is dismissed.
    const isAwaitingDismissal = isDisableUnsettled && !isDisableInProgress
    return (
      <>
        <AccountControl lostFocusRef={lostAccountFocusRef} />
        <CenteredLoading
          ref={targetRef}
          isWaiting={isAwaitingDismissal}
          message={
            isAwaitingDismissal
              ? `Dismiss the account message to continue to ${name}.`
              : `Selecting ${name}...`
          }
        />
      </>
    )
  }

  // Multiple organizations - show picker dialog
  return (
    <Dialog
      open={true}
      onOpenChange={(open) => {
        if (!open && onLogout) {
          onLogout()
          navigate('/login', { replace: true })
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Select Organization</DialogTitle>
          <DialogDescription>Choose which organization you want to work with</DialogDescription>
        </DialogHeader>
        <Select
          value={selectedOrgId}
          disabled={isDisableInProgress}
          onValueChange={(value) => {
            setSelectedOrgId(value)
            onSelect(value)
          }}
        >
          <SelectTrigger aria-label="Select organization">
            <SelectValue placeholder="Select an organization" />
          </SelectTrigger>
          <SelectContent className="max-h-[var(--radix-select-content-available-height)]">
            {organizations.map((org) => (
              <SelectItem
                key={org.id}
                value={org.id}
                aria-label={`Select ${org.name}${org.enabled ? '' : ' (Disabled)'}`}
              >
                {org.name}
                {org.enabled ? '' : ' (Disabled)'}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {isDisableInProgress && <SelectionPaused />}
        <DialogFooter className="flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-between">
          <UserMenu noticeAlign="start" />
          {onLogout && (
            <Button variant="ghost" onClick={onLogout}>
              Logout Instead
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The account menu of the states with no other place for it. */
function AccountControl({
  lostFocusRef,
}: {
  lostFocusRef: { current: boolean }
}): React.ReactElement {
  // Read before React removes the menu. Its menu and dialog are portalled, so any focus counts.
  useLayoutEffect(
    () => () => {
      lostFocusRef.current = document.activeElement !== document.body
    },
    [lostFocusRef]
  )

  return (
    <div className="fixed right-4 top-4 z-20">
      <UserMenu />
    </div>
  )
}
