import { useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useEffect, useSyncExternalStore } from 'react'
import { Link, Outlet, useLocation } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { organizationKeys, useOrganizationDiscovery } from '@/hooks/useOrganizations'
import {
  clearSelectedOrganization,
  getSelectedOrganization,
  subscribeSelectedOrganization,
} from '@/lib/organization'
import { Header } from './Header'
import { Sidebar } from './Sidebar'

interface LayoutProps {
  children?: ReactNode
}

export function Layout({ children }: LayoutProps): React.ReactElement {
  const location = useLocation()
  const queryClient = useQueryClient()
  const selectedId = useSyncExternalStore(
    subscribeSelectedOrganization,
    getSelectedOrganization,
    () => null
  )
  const {
    data: organizations,
    isLoading: discoveryLoading,
    isFetching: discoveryFetching,
    isError: discoveryFailed,
    error: discoveryError,
    refetch,
  } = useOrganizationDiscovery()
  const selectedOrganization = organizations?.find((organization) => organization.id === selectedId)
  const isRecoveryRoute =
    selectedId !== null && location.pathname === `/organizations/${selectedId}`

  // Deleted, or disabled for this member: nothing can be requested for it any more.
  const selectionMissing =
    selectedId !== null && organizations !== undefined && !selectedOrganization

  useEffect(() => {
    if (selectionMissing && !discoveryFetching && !discoveryFailed) clearSelectedOrganization()
  }, [selectionMissing, discoveryFetching, discoveryFailed])

  useEffect(() => {
    const handleOrganizationCleared = () => {
      void (async () => {
        await queryClient.cancelQueries()
        for (const key of [
          ['users'],
          ['memberships'],
          ['documents'],
          organizationKeys.lists(),
          organizationKeys.details(),
        ]) {
          queryClient.removeQueries({ queryKey: key })
        }
        await queryClient.invalidateQueries({ queryKey: organizationKeys.discoveries() })
      })()
    }
    window.addEventListener('org:cleared', handleOrganizationCleared)
    return () => window.removeEventListener('org:cleared', handleOrganizationCleared)
  }, [queryClient])

  const content =
    (selectedId && discoveryLoading) || (selectionMissing && !discoveryFailed) ? (
      <Card>
        <CardHeader>
          <CardTitle>Checking organization access</CardTitle>
          <CardDescription>Loading current organization status.</CardDescription>
        </CardHeader>
      </Card>
    ) : selectedId && discoveryFailed ? (
      <Card>
        <CardHeader>
          <CardTitle>Organization access unavailable</CardTitle>
          <CardDescription>
            {discoveryError instanceof Error
              ? discoveryError.message
              : 'Could not verify organization access.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button onClick={() => void refetch()}>Retry</Button>
        </CardContent>
      </Card>
    ) : selectedOrganization?.enabled === false && !isRecoveryRoute ? (
      <Card>
        <CardHeader>
          <CardTitle>Organization disabled</CardTitle>
          <CardDescription>
            This organization’s resources are unavailable. Open its details to restore access, or
            choose another organization from the header.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild>
            <Link to={`/organizations/${selectedOrganization.id}`}>View organization details</Link>
          </Button>
        </CardContent>
      </Card>
    ) : (
      (children ?? <Outlet />)
    )

  return (
    <div className="flex h-screen overflow-hidden">
      <Sidebar />
      <div className="flex flex-1 flex-col overflow-hidden">
        <Header />
        <main className="flex-1 overflow-y-auto bg-muted/30 p-4 md:p-6">{content}</main>
      </div>
    </div>
  )
}
