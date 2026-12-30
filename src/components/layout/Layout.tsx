import { useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useEffect, useRef, useSyncExternalStore } from 'react'
import { Link, Outlet, useLocation } from 'react-router-dom'
import { RetryButton } from '@/components/shared/RetryButton'
import { useHeldRetry } from '@/components/shared/useHeldRetry'
import { Button } from '@/components/ui/button'
import { organizationKeys, useOrganizationDiscovery } from '@/hooks/useOrganizations'
import {
  clearSelectedOrganization,
  getSelectedOrganization,
  subscribeSelectedOrganization,
} from '@/lib/organization'
import { GateCard } from './GateCard'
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
  const discovery = useOrganizationDiscovery()
  const {
    data: organizations,
    isLoading: discoveryLoading,
    isFetching: discoveryFetching,
    isError: discoveryFailed,
  } = discovery
  const mainRef = useRef<HTMLElement>(null)
  const retry = useHeldRetry(discovery, mainRef)
  const selectedOrganization = organizations?.find((organization) => organization.id === selectedId)
  // Organization pages send no scoped request for a disabled selection, and offer the way back.
  const isRecoveryRoute =
    location.pathname === '/organizations' || location.pathname.startsWith('/organizations/')

  // Deleted, or disabled for this member: nothing can be requested for it any more.
  const selectionMissing =
    selectedId !== null && organizations !== undefined && !selectedOrganization

  useEffect(() => {
    if (selectionMissing && !discoveryFetching && !discoveryFailed) clearSelectedOrganization()
  }, [selectionMissing, discoveryFetching, discoveryFailed])

  // The client reports a loss after clearing the selection, and also when nothing was selected.
  const heldSelectionRef = useRef<string | null>(null)
  useEffect(() => {
    if (selectedId) heldSelectionRef.current = selectedId
  }, [selectedId])

  useEffect(() => {
    const handleOrganizationCleared = () => {
      // Cleaning up with nothing lost would refetch the same refused read without end.
      if (!heldSelectionRef.current) return
      heldSelectionRef.current = null
      // All at once, before React renders the cleared selection: a later removal would also take
      // the queries that render starts, and leave their pages with neither data nor an error.
      void queryClient.cancelQueries()
      for (const key of [
        ['users'],
        ['memberships'],
        ['documents'],
        organizationKeys.lists(),
        organizationKeys.details(),
      ]) {
        queryClient.removeQueries({ queryKey: key })
      }
      void queryClient.invalidateQueries({ queryKey: organizationKeys.discoveries() })
    }
    window.addEventListener('org:cleared', handleOrganizationCleared)
    return () => window.removeEventListener('org:cleared', handleOrganizationCleared)
  }, [queryClient])

  // Checked first: while a retry runs, the query is back to pending and must not replace the card.
  const isAccessUnverified = retry.isRetrying || (discoveryFailed && !selectedOrganization)
  const content =
    selectedId && isAccessUnverified ? (
      <GateCard
        title="Organization access unavailable"
        description={
          retry.error instanceof Error
            ? retry.error.message
            : 'Could not verify organization access.'
        }
        isFailure
        announcementKey={discovery.errorUpdateCount}
      >
        <RetryButton retry={retry} />
      </GateCard>
    ) : (selectedId && discoveryLoading) || (selectionMissing && !discoveryFailed) ? (
      <GateCard
        title="Checking organization access"
        description="Loading current organization status."
      />
    ) : selectedOrganization?.enabled === false && !isRecoveryRoute ? (
      <GateCard
        title="Organization disabled"
        description="This organization’s resources are unavailable. Open its details to restore access, or choose another organization from the header."
      >
        <Button asChild>
          <Link to={`/organizations/${selectedOrganization.id}`}>View organization details</Link>
        </Button>
      </GateCard>
    ) : (
      (children ?? <Outlet />)
    )

  return (
    <div className="flex h-screen overflow-hidden">
      <Sidebar />
      <div className="flex flex-1 flex-col overflow-hidden">
        <Header />
        {/* Focusable so a retry can land here once the page it was for appears. */}
        <main
          ref={mainRef}
          tabIndex={-1}
          className="flex-1 overflow-y-auto bg-muted/30 p-4 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:p-6"
        >
          {content}
        </main>
      </div>
    </div>
  )
}
