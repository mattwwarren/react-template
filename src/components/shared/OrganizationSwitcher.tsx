import { Building2, Loader2 } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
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

export function OrganizationSwitcher(): React.ReactElement | null {
  const [isSwitching, setIsSwitching] = useState(false)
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
            <span className="shrink-0 text-xs font-medium text-muted-foreground">Disabled</span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel>Switch Organization</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {organizations.map((organization) => {
          const disabled = !organization.enabled
          return (
            <DropdownMenuItem
              key={organization.id}
              onClick={() => handleSwitch(organization.id)}
              className={organization.id === selectedOrgId ? 'bg-accent' : ''}
              disabled={isSwitching}
            >
              <span className="min-w-0 flex-1 truncate">{organization.name}</span>
              {disabled && <span className="text-xs text-muted-foreground">Disabled</span>}
              {organization.id === selectedOrgId && (
                <span className="text-xs text-accent-foreground">Current</span>
              )}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
