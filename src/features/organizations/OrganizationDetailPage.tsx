import { useState, useSyncExternalStore } from 'react'
import { useParams } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { useOrganization, useOrganizationDiscovery } from '@/hooks'
import { getSelectedOrganization, subscribeSelectedOrganization } from '@/lib/organization'
import { OrganizationDetailView } from './OrganizationDetailView'
import { BackToOrganizations, OrganizationUnselected } from './OrganizationUnselected'
import { RefusalNotice } from './RefusalNotice'

export function OrganizationDetailPage(): React.ReactElement {
  const { id } = useParams<{ id: string }>()
  const selectedId = useSyncExternalStore(
    subscribeSelectedOrganization,
    getSelectedOrganization,
    () => null
  )
  const detail = useOrganization(id ?? '')
  const discovery = useOrganizationDiscovery()
  const [refusal, setRefusal] = useState({ id: '', message: '' })

  if (!id) {
    return <h1 className="text-3xl font-bold">Organization not found</h1>
  }

  const refusalNotice = refusal.id === id && refusal.message && (
    <RefusalNotice message={refusal.message} />
  )
  const withRefusal = (content: React.ReactElement) => (
    <div className="space-y-6">
      {refusalNotice}
      {content}
    </div>
  )

  if (selectedId !== id) {
    if (discovery.isLoading) {
      return withRefusal(
        <div className="space-y-6">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-48" />
        </div>
      )
    }
    if (discovery.isError && !discovery.data) {
      return withRefusal(
        <Card>
          <CardHeader>
            <CardTitle>
              <h1>Organization details unavailable</h1>
            </CardTitle>
            <CardDescription role="alert">
              {discovery.error instanceof Error
                ? discovery.error.message
                : 'Could not load organizations.'}
            </CardDescription>
          </CardHeader>
        </Card>
      )
    }
    const organization = discovery.data?.find((candidate) => candidate.id === id)
    if (!organization) {
      return withRefusal(
        <div className="space-y-6">
          <BackToOrganizations />
          <h1 className="text-3xl font-bold">Organization not found</h1>
        </div>
      )
    }
    return withRefusal(<OrganizationUnselected organization={organization} read={discovery} />)
  }

  if (detail.isError && !detail.data) {
    return withRefusal(
      <Card>
        <CardHeader>
          <CardTitle>
            <h1>Organization details unavailable</h1>
          </CardTitle>
          <CardDescription role="alert">
            {detail.error instanceof Error
              ? detail.error.message
              : 'Could not load organization details.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button onClick={() => void detail.refetch()}>Retry</Button>
        </CardContent>
      </Card>
    )
  }

  // Owner actions come only from a role read after this page mounted.
  if (detail.isLoading || !detail.isFetchedAfterMount) {
    return withRefusal(
      <div className="space-y-6">
        <div className="flex items-center gap-4">
          <Skeleton className="h-10 w-10" />
          <div className="space-y-2">
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-4 w-64" />
          </div>
        </div>
        <div className="grid gap-6 md:grid-cols-2">
          <Skeleton className="h-48" />
          <Skeleton className="h-48" />
        </div>
      </div>
    )
  }

  const organization = detail.data
  if (!organization || organization.id !== id) {
    return <h1 className="text-3xl font-bold">Organization not found</h1>
  }

  return (
    <OrganizationDetailView
      organization={organization}
      read={detail}
      onRefusal={(message) => {
        // Kept only when the refusal also cost the selection, which replaces this view.
        const isReplaced = getSelectedOrganization() !== id
        setRefusal({ id, message: isReplaced ? message : '' })
      }}
    />
  )
}

export default OrganizationDetailPage
