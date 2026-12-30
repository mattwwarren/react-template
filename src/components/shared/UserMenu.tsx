import { LogOut, User as UserIcon } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '@/auth'
import { readSessionRevision, subscribeSessionRevision } from '@/auth/sessionRevision'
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
import { InvalidatedAccountConsentError, useDisableMyAccount } from '@/hooks/useUsers'

const ACCOUNT_WARNING =
  'Disabling your account will sign you out and prevent you from accessing this application through any of your linked identities. You cannot undo this action.'
const INVALIDATED_CONSENT =
  'Your session changed or could not be verified. Check which account is signed in and confirm again.'
const LOGOUT_FAILURE = 'Sign out could not be completed.'

interface ConsentBinding {
  actorId: string
  revision: string
  generation: number
  reader: () => Promise<string | null>
  readActorId: () => Promise<string | null>
  isCurrent: () => boolean
}

export function UserMenu(): React.ReactElement {
  const auth = useAuth()
  const authRef = useRef(auth)
  authRef.current = auth
  const disableMutation = useDisableMyAccount()
  const [isDisableOpen, setIsDisableOpen] = useState(false)
  const [binding, setBinding] = useState<ConsentBinding | null>(null)
  const bindingRef = useRef<ConsentBinding | null>(null)
  const generationRef = useRef(0)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const logoutActorRef = useRef<string | null>(null)
  const [status, setStatus] = useState('')
  const [logoutError, setLogoutError] = useState<string | null>(null)
  const [isLogoutPending, setIsLogoutPending] = useState(false)
  const [disableSucceeded, setDisableSucceeded] = useState(false)

  const initials =
    auth.user?.name
      ?.split(' ')
      .map((name) => name[0])
      .join('')
      .toUpperCase() || 'U'

  const discardConsent = useCallback((message = '', expectedGeneration?: number): void => {
    if (expectedGeneration !== undefined && bindingRef.current?.generation !== expectedGeneration) {
      return
    }
    generationRef.current += 1
    bindingRef.current = null
    setBinding(null)
    setIsDisableOpen(false)
    if (message) setStatus(message)
  }, [])

  const invalidateIfStale = useCallback(
    (current: typeof auth): void => {
      const active = bindingRef.current
      if (
        active &&
        (!current.isAuthenticated ||
          current.isLoading ||
          current.user?.id !== active.actorId ||
          current.readActorId !== active.reader ||
          !active.isCurrent())
      ) {
        discardConsent(INVALIDATED_CONSENT, active.generation)
      }
    },
    [discardConsent]
  )

  function openDisableConfirmation(): void {
    const actorId = authRef.current.user?.id
    const reader = authRef.current.readActorId
    const revision = readSessionRevision()
    if (!actorId || !authRef.current.isAuthenticated || authRef.current.isLoading || !revision) {
      setStatus(INVALIDATED_CONSENT)
      return
    }

    disableMutation.reset()
    setStatus('')
    setLogoutError(null)
    const generation = generationRef.current + 1
    generationRef.current = generation
    const nextBinding: ConsentBinding = {
      actorId,
      revision,
      generation,
      reader,
      readActorId: reader,
      isCurrent: () => {
        const latest = authRef.current
        return (
          generationRef.current === generation &&
          bindingRef.current?.generation === generation &&
          latest.isAuthenticated &&
          !latest.isLoading &&
          latest.user?.id === actorId &&
          latest.readActorId === reader &&
          readSessionRevision() === revision
        )
      },
    }
    bindingRef.current = nextBinding
    setBinding(nextBinding)
    setIsDisableOpen(true)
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

  async function confirmDisable(): Promise<void> {
    const active = bindingRef.current
    if (!active?.isCurrent()) {
      discardConsent(INVALIDATED_CONSENT)
      return
    }

    try {
      const result = await disableMutation.mutateAsync(active)
      if (result.actorChanged || !active.isCurrent()) {
        discardConsent(INVALIDATED_CONSENT, active.generation)
        return
      }

      discardConsent('Account disabled. Signing you out.', active.generation)
      setDisableSucceeded(true)
      await performLogout(active.actorId)
    } catch (error) {
      if (error instanceof InvalidatedAccountConsentError) {
        discardConsent(INVALIDATED_CONSENT, active.generation)
        return
      }
      if (active.isCurrent()) {
        setStatus('')
        // The shared alert dialog stays open and displays the original API explanation.
      } else {
        discardConsent(INVALIDATED_CONSENT, active.generation)
      }
    }
  }

  useEffect(() => {
    invalidateIfStale(auth)
  }, [auth, invalidateIfStale])

  useEffect(() => {
    if (!logoutActorRef.current || !auth.error?.toLowerCase().includes('sign out')) return
    setLogoutError(auth.error)
  }, [auth.error])

  useEffect(() => {
    if (!binding) return
    const generation = binding.generation
    const invalidate = () => discardConsent(INVALIDATED_CONSENT, generation)
    const checkProvider = async () => {
      try {
        const actorId = await binding.reader()
        if (actorId !== binding.actorId || !binding.isCurrent()) invalidate()
      } catch {
        invalidate()
      }
    }
    const checkRevision = () => {
      if (readSessionRevision() !== binding.revision) invalidate()
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void checkProvider()
    }

    const unsubscribe = subscribeSessionRevision(checkRevision)
    window.addEventListener('focus', checkProvider)
    window.addEventListener('pageshow', checkProvider)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      unsubscribe()
      window.removeEventListener('focus', checkProvider)
      window.removeEventListener('pageshow', checkProvider)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [binding, discardConsent])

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

  function closeDisableConfirmation(open: boolean): void {
    if (open) return
    if (disableMutation.isPending) discardConsent('', bindingRef.current?.generation)
    else discardConsent()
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
        open={isDisableOpen}
        onOpenChange={closeDisableConfirmation}
        title="Disable my account"
        description={ACCOUNT_WARNING}
        confirmLabel="Disable my account"
        pendingLabel="Disabling..."
        onConfirm={confirmDisable}
        isPending={disableMutation.isPending}
        cancelDisabled={false}
        error={disableMutation.error?.message ?? null}
        returnFocusRef={triggerRef}
      />
    </div>
  )
}
