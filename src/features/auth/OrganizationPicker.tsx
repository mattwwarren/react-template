import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '@/auth'
import { LoadingSpinner, UserMenu } from '@/components/shared'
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
import { WelcomePage } from './WelcomePage'

interface OrganizationPickerProps {
  /** Callback when org selected - MUST be memoized with useCallback */
  onSelect: (orgId: string) => void
  /** Optional logout callback */
  onLogout?: () => void
}

// Centralized loading component (review fix #7)
function CenteredLoading({ message }: { message?: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <div className="text-center">
        <LoadingSpinner />
        {message && <p className="mt-4 text-sm text-muted-foreground">{message}</p>}
      </div>
    </div>
  )
}

// Error display component (review fix #2)
function ErrorDisplay({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <div className="space-y-4 text-center">
        <p className="text-destructive-text">Failed to load organizations</p>
        <p className="text-sm text-muted-foreground">{error.message}</p>
        <Button onClick={onRetry}>Retry</Button>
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
  const wasAuthenticatedRef = useRef(false)
  const [selectedOrgId, setSelectedOrgId] = useState<string>('')
  const { data: organizations, isLoading, isError, error, refetch } = useOrganizationDiscovery()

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
      autoSelectedRef.current = true
      onSelect(firstOrg.id)
    }
  }, [organizations, onSelect])

  if (isLoading) {
    return (
      <>
        <AccountControl />
        <CenteredLoading message="Loading organizations..." />
      </>
    )
  }

  if (isError) {
    return (
      <>
        <AccountControl />
        <ErrorDisplay error={error as Error} onRetry={() => void refetch()} />
      </>
    )
  }

  if (!organizations || organizations.length === 0) {
    return <WelcomePage />
  }

  if (organizations.length === 1 && organizations[0]?.enabled) {
    return (
      <>
        <AccountControl />
        <CenteredLoading message={`Selecting ${organizations[0].name}...`} />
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

function AccountControl(): React.ReactElement {
  return (
    <div className="fixed right-4 top-4 z-20">
      <UserMenu />
    </div>
  )
}
