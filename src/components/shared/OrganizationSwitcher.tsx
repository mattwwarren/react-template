import { Building2, Loader2 } from 'lucide-react'
import { useId, useState, useSyncExternalStore } from 'react'
import { useIsDisableInProgress } from '@/auth/reloadGuard'
import { SELECTION_PAUSED } from '@/components/shared/SelectionPaused'
import { badgeVariants } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useOrganizationDiscovery } from '@/hooks/useOrganizations'
import {
  getSelectedOrganization,
  setSelectedOrganization,
  subscribeSelectedOrganization,
} from '@/lib/organization'
import { cn } from '@/lib/utils'

export function OrganizationSwitcher(): React.ReactElement | null {
  const [isSwitching, setIsSwitching] = useState(false)
  // Switching reloads the page, which would cut off a self-disable.
  const isPaused = useIsDisableInProgress()
  const pausedId = useId()
  const { data: organizations } = useOrganizationDiscovery()
  const selectedOrgId = useSyncExternalStore(
    subscribeSelectedOrganization,
    getSelectedOrganization,
    () => null
  )
  const selectedOrg = organizations?.find((organization) => organization.id === selectedOrgId)

  function handleSwitch(newOrgId: string): void {
    if (newOrgId === selectedOrgId) return
    setIsSwitching(true)
    setSelectedOrganization(newOrgId)
    window.location.reload()
  }

  if (!organizations || organizations.length === 0) return null

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="min-w-0 max-w-56 gap-2"
          disabled={isSwitching}
          title={selectedOrg?.name}
        >
          {isSwitching ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Building2 className="h-4 w-4 shrink-0" />
          )}
          <span className="truncate">
            {isSwitching ? 'Switching...' : (selectedOrg?.name ?? 'Select Organization')}
          </span>
          {!isSwitching && selectedOrg && !selectedOrg.enabled && (
            <span className={cn(badgeVariants({ variant: 'outline' }), 'shrink-0')}>Disabled</span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-64"
        aria-describedby={isPaused ? pausedId : undefined}
      >
        <DropdownMenuLabel>Switch Organization</DropdownMenuLabel>
        {isPaused && (
          <DropdownMenuLabel id={pausedId} className="pt-0 font-normal text-muted-foreground">
            {SELECTION_PAUSED}
          </DropdownMenuLabel>
        )}
        <DropdownMenuSeparator />
        {organizations.map((organization) => {
          const disabled = !organization.enabled
          return (
            <DropdownMenuItem
              key={organization.id}
              onClick={() => handleSwitch(organization.id)}
              className={cn('flex-wrap gap-x-2', organization.id === selectedOrgId && 'bg-accent')}
              disabled={isSwitching || isPaused}
            >
              <span className="min-w-40 flex-1 whitespace-normal break-words">
                {organization.name}
              </span>
              {disabled && (
                <span className={cn(badgeVariants({ variant: 'outline' }), 'shrink-0')}>
                  Disabled
                </span>
              )}
              {organization.id === selectedOrgId && (
                <span className="shrink-0 text-xs text-accent-foreground">Current</span>
              )}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
