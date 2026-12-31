import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useParams } from 'react-router-dom'
import { GateCard } from '@/components/layout/GateCard'
import { PageHeading } from '@/components/shared/PageHeading'
import { RetryButton } from '@/components/shared/RetryButton'
import { type HeldRetry, useHeldRetry } from '@/components/shared/useHeldRetry'
import { Skeleton } from '@/components/ui/skeleton'
import { useOrganization, useOrganizationDiscovery } from '@/hooks'
import { getSelectedOrganization, subscribeSelectedOrganization } from '@/lib/organization'
import { OrganizationDetailView } from './OrganizationDetailView'
import { BackToOrganizations, OrganizationUnselected } from './OrganizationUnselected'
import { RefusalNotice } from './RefusalNotice'

function DetailUnavailable({
  retry,
  failureCount,
  fallback,
  headingRef,
}: {
  retry: HeldRetry
  failureCount: number
  fallback: string
  headingRef: React.RefObject<HTMLHeadingElement | null>
}): React.ReactElement {
  return (
    <GateCard
      title="Organization details unavailable"
      description={retry.error instanceof Error ? retry.error.message : fallback}
      isFailure
      announcementKey={failureCount}
      headingRef={headingRef}
    >
      <RetryButton retry={retry} />
    </GateCard>
  )
}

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
  const headingRef = useRef<HTMLHeadingElement>(null)
  const detailRetry = useHeldRetry(detail, headingRef)
  const listRetry = useHeldRetry(discovery, headingRef)
  // A selection lost under this view takes the focused control with it.
  const heldIdRef = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (selectedId === id) {
      heldIdRef.current = id
    } else if (heldIdRef.current === id && headingRef.current) {
      // Waits for the replacement's heading, which can come after a discovery read.
      heldIdRef.current = undefined
      if (document.activeElement === document.body) headingRef.current.focus()
    }
  })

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
    const organization = discovery.data?.find((candidate) => candidate.id === id)
    // A failed read says nothing about whether the organization exists.
    if (listRetry.isRetrying || (discovery.isError && !organization)) {
      return withRefusal(
        <DetailUnavailable
          retry={listRetry}
          failureCount={discovery.errorUpdateCount}
          fallback="Could not load organizations."
          headingRef={headingRef}
        />
      )
    }
    if (discovery.isLoading) {
      return withRefusal(
        <div className="space-y-6">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-48" />
        </div>
      )
    }
    if (!organization) {
      return withRefusal(
        <div className="space-y-6">
          <BackToOrganizations />
          <PageHeading ref={headingRef}>Organization not found</PageHeading>
        </div>
      )
    }
    return withRefusal(
      <OrganizationUnselected
        organization={organization}
        read={discovery}
        headingRef={headingRef}
      />
    )
  }

  // Held while retrying, when a query with no data is pending again.
  if (detailRetry.isRetrying || (detail.isError && !detail.data)) {
    return withRefusal(
      <DetailUnavailable
        retry={detailRetry}
        failureCount={detail.errorUpdateCount}
        fallback="Could not load organization details."
        headingRef={headingRef}
      />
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
    return <PageHeading ref={headingRef}>Organization not found</PageHeading>
  }

  return (
    <OrganizationDetailView
      organization={organization}
      read={detail}
      headingRef={headingRef}
      onRefusal={(message) => {
        // Kept only when the refusal also cost the selection, which replaces this view.
        const isReplaced = getSelectedOrganization() !== id
        setRefusal({ id, message: isReplaced ? message : '' })
      }}
    />
  )
}

export default OrganizationDetailPage
