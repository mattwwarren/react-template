import { LogOut, User as UserIcon } from 'lucide-react'
import { useCallback, useRef } from 'react'
import { useAuth } from '@/auth'
import { AccountNotice } from '@/components/shared/AccountNotice'
import { useAccountFocusHandoff } from '@/components/shared/accountFocus'
import { DeleteConfirmDialog } from '@/components/shared/DeleteConfirmDialog'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useAccountDisableConsent } from '@/hooks/useAccountDisableConsent'
import { useSignOut } from '@/hooks/useSignOut'

const ACCOUNT_WARNING =
  'Disabling your account will sign you out and prevent you from accessing this application through any of your linked identities. You cannot undo this action.'

export function UserMenu({
  noticeAlign = 'end',
  receivesFocus = false,
}: {
  noticeAlign?: 'start' | 'end'
  /** Set on the app header's menu, which replaces the post-login picker's. */
  receivesFocus?: boolean
}): React.ReactElement {
  const auth = useAuth()
  const session = useSignOut()
  const consent = useAccountDisableConsent({
    onDisabled: (actorId) => void session.signOut(actorId, true),
  })
  const triggerRef = useRef<HTMLButtonElement>(null)
  useAccountFocusHandoff(triggerRef, receivesFocus)

  const initials =
    auth.user?.name
      ?.split(' ')
      .map((name) => name[0])
      .join('')
      .toUpperCase() || 'U'

  const containerRef = useRef<HTMLDivElement>(null)
  /** Where focus goes when a notice control disappears. */
  const focusAccountControl = useCallback((): void => {
    const control = triggerRef.current ?? containerRef.current
    control?.focus()
  }, [])

  const { attempt } = session
  const canRetry = session.error !== null && !session.replaced
  const isSigningOut = attempt?.isPending === true
  const isDisabledActor = attempt?.accountDisabled === true && attempt.actorId === auth.user?.id
  const isHidden = attempt?.hidden === true

  const messages = consent.notice ? [consent.notice] : []
  if (!isHidden && isSigningOut && attempt?.accountDisabled) {
    messages.push('Account disabled. Signing you out.')
  }
  if (!isHidden && !isSigningOut) {
    if (attempt?.accountDisabled && canRetry) messages.push('Account disabled. Retry sign out.')
    if (session.error) messages.push(session.error)
  }

  const notice = (
    <AccountNotice
      align={noticeAlign}
      messages={messages}
      onRetry={canRetry && !isHidden ? () => void session.retry() : undefined}
      isRetrying={isSigningOut}
      restoreRetryFocus={attempt?.retried === true}
      containerRef={containerRef}
      onFocusLost={focusAccountControl}
      onDismiss={() => {
        // Escape can come from elsewhere on the page, where the user's place is kept.
        const focused = document.activeElement
        const isHere = focused === document.body || containerRef.current?.contains(focused)
        if (isHere) focusAccountControl()
        consent.setNotice('')
        // A pending or retryable attempt is kept: forgetting it would offer an unguarded logout.
        if (canRetry || isSigningOut) session.hide()
        else session.clear()
      }}
    />
  )

  function openDisableConfirmation(): void {
    session.clear()
    consent.open()
  }

  if (!auth.isAuthenticated) {
    return (
      <div ref={containerRef} tabIndex={-1} className="relative flex items-center gap-2">
        <Button
          variant="ghost"
          size="icon"
          className="rounded-full"
          disabled
          aria-label="Account unavailable"
        >
          <Avatar className="h-8 w-8">
            <AvatarFallback>?</AvatarFallback>
          </Avatar>
        </Button>
        {notice}
      </div>
    )
  }

  return (
    <div ref={containerRef} className="relative flex items-center gap-2">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={triggerRef}
            variant="ghost"
            size="icon"
            className="rounded-full"
            aria-label={`Account menu ${initials}`}
          >
            <Avatar className="h-8 w-8">
              <AvatarFallback>{initials}</AvatarFallback>
            </Avatar>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>
            <div className="flex flex-col space-y-1">
              <p className="text-sm font-medium">{auth.user?.name}</p>
              <p className="text-xs text-muted-foreground">{auth.user?.email}</p>
            </div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled>
            <UserIcon className="mr-2 h-4 w-4" />
            Profile (Coming Soon)
          </DropdownMenuItem>
          {!isDisabledActor && !canRetry && !isSigningOut && (
            <DropdownMenuItem
              onSelect={openDisableConfirmation}
              className="text-destructive-text focus:text-destructive-text-focus"
            >
              Disable my account
            </DropdownMenuItem>
          )}
          {canRetry || isSigningOut ? (
            <DropdownMenuItem disabled={isSigningOut} onSelect={() => void session.retry()}>
              {isSigningOut ? 'Signing out...' : 'Retry sign out'}
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onSelect={() => void session.signOut()}>
              <LogOut className="mr-2 h-4 w-4" />
              Logout
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {notice}
      <DeleteConfirmDialog
        open={consent.isOpen}
        onOpenChange={(open) => {
          if (!open) consent.cancel()
        }}
        title="Disable my account"
        description={ACCOUNT_WARNING}
        confirmLabel="Disable my account"
        pendingLabel="Disabling..."
        onConfirm={consent.confirm}
        isPending={consent.isPending}
        cancelDisabled={consent.isDispatched}
        error={consent.error}
        returnFocusRef={triggerRef}
      />
    </div>
  )
}
