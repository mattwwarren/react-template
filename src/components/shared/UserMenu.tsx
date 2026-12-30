import { LogOut, User as UserIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useAuth } from '@/auth'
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
import { INVALIDATED_CONSENT, useAccountDisableConsent } from '@/hooks/useAccountDisableConsent'

const ACCOUNT_WARNING =
  'Disabling your account will sign you out and prevent you from accessing this application through any of your linked identities. You cannot undo this action.'
const LOGOUT_FAILURE = 'Sign out could not be completed.'

export function UserMenu(): React.ReactElement {
  const auth = useAuth()
  const authRef = useRef(auth)
  authRef.current = auth
  const triggerRef = useRef<HTMLButtonElement>(null)
  const logoutActorRef = useRef<string | null>(null)
  const [logoutError, setLogoutError] = useState<string | null>(null)
  const [isLogoutPending, setIsLogoutPending] = useState(false)
  const [disableSucceeded, setDisableSucceeded] = useState(false)
  const consent = useAccountDisableConsent({
    onDisabled: (actorId) => {
      setDisableSucceeded(true)
      setStatus('Account disabled. Signing you out.')
      void performLogout(actorId)
    },
  })
  const status = consent.notice
  const setStatus = consent.setNotice

  const initials =
    auth.user?.name
      ?.split(' ')
      .map((name) => name[0])
      .join('')
      .toUpperCase() || 'U'

  function openDisableConfirmation(): void {
    setLogoutError(null)
    consent.open()
  }

  async function performLogout(expectedActorId?: string): Promise<void> {
    const current = authRef.current
    const canRetryAfterProviderSignOut =
      !current.user &&
      expectedActorId !== undefined &&
      logoutActorRef.current === expectedActorId &&
      (current.error?.toLowerCase().includes('sign out') === true || disableSucceeded)
    if (
      expectedActorId &&
      ((current.user && current.user.id !== expectedActorId) ||
        (!current.user && !canRetryAfterProviderSignOut) ||
        current.isLoading)
    ) {
      setLogoutError(INVALIDATED_CONSENT)
      return
    }

    setIsLogoutPending(true)
    setLogoutError(null)
    const actorToLogout = expectedActorId ?? current.user?.id ?? null
    logoutActorRef.current = actorToLogout
    try {
      await authRef.current.logout(expectedActorId)
      const latest = authRef.current
      if (latest.error?.toLowerCase().includes('sign out')) {
        throw new Error(latest.error)
      }
      if (expectedActorId && (await latest.readActorId()) === expectedActorId) {
        throw new Error('Sign out did not finish. Retry sign out.')
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : LOGOUT_FAILURE
      logoutActorRef.current = actorToLogout
      setLogoutError(message)
      setStatus(disableSucceeded ? 'Account disabled. Retry sign out.' : '')
    } finally {
      setIsLogoutPending(false)
    }
  }

  useEffect(() => {
    if (!logoutActorRef.current || !auth.error?.toLowerCase().includes('sign out')) return
    setLogoutError(auth.error)
  }, [auth.error])

  const providerLogoutError = auth.error?.toLowerCase().includes('sign out') ? auth.error : null
  const visibleLogoutError = logoutError ?? providerLogoutError
  const retryLogout = () => {
    const actorId = logoutActorRef.current
    const latest = authRef.current
    const providerReportedFailure = latest.error?.toLowerCase().includes('sign out') === true
    if (
      actorId &&
      ((latest.user && latest.user.id !== actorId) ||
        (!latest.user && !providerReportedFailure && !disableSucceeded))
    ) {
      setLogoutError(INVALIDATED_CONSENT)
      return
    }
    void performLogout(actorId ?? undefined)
  }

  if (!auth.isAuthenticated) {
    return (
      <div className="flex items-center gap-2">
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
        {visibleLogoutError && (
          <div className="max-w-64 space-y-1">
            <p role="alert" className="text-sm text-destructive-text">
              {visibleLogoutError}
            </p>
            <Button variant="outline" size="sm" disabled={isLogoutPending} onClick={retryLogout}>
              {isLogoutPending ? 'Signing out...' : 'Retry sign out'}
            </Button>
          </div>
        )}
        {status && (
          <p role="status" aria-live="assertive" className="sr-only">
            {status}
          </p>
        )}
      </div>
    )
  }

  return (
    <div className="flex items-center gap-2">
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
          {!disableSucceeded && !visibleLogoutError && (
            <DropdownMenuItem
              onSelect={openDisableConfirmation}
              className="text-destructive-text focus:text-destructive-text-focus"
            >
              Disable my account
            </DropdownMenuItem>
          )}
          {visibleLogoutError ? (
            <DropdownMenuItem disabled={isLogoutPending} onSelect={retryLogout}>
              {isLogoutPending ? 'Signing out...' : 'Retry sign out'}
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onSelect={() => void performLogout(auth.user?.id)}>
              <LogOut className="mr-2 h-4 w-4" />
              Logout
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {status && (
        <p role="status" aria-live="assertive" className="sr-only">
          {status}
        </p>
      )}
      {visibleLogoutError && (
        <p role="alert" className="sr-only">
          {visibleLogoutError}
        </p>
      )}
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
