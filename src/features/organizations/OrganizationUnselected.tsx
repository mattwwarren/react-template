import { ArrowLeft } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { Organization } from '@/api/types'
import { useIsDisableInProgress } from '@/auth/reloadGuard'
import { PageHeading } from '@/components/shared/PageHeading'
import { ReadUnavailable } from '@/components/shared/ReadUnavailable'
import { SelectionPaused } from '@/components/shared/SelectionPaused'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { setSelectedOrganization } from '@/lib/organization'

export function BackToOrganizations(): React.ReactElement {
  return (
    <Button variant="ghost" size="icon" className="shrink-0" asChild>
      <Link to="/organizations" aria-label="Back to organizations">
        <ArrowLeft className="h-4 w-4" />
      </Link>
    </Button>
  )
}

/** Discovery metadata for an organization that is not selected, with no scoped requests. */
export function OrganizationUnselected({
  organization,
  read,
  headingRef,
}: {
  organization: Organization
  /** The discovery query, which may since have failed to refetch. */
  read: React.ComponentProps<typeof ReadUnavailable>['read']
  /** Owned by the page, which moves focus here after retrying a failed list read. */
  headingRef: React.RefObject<HTMLHeadingElement | null>
}): React.ReactElement {
  const disabled = !organization.enabled
  // Selecting reloads the page, which would cut off a self-disable.
  const isPaused = useIsDisableInProgress()
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <BackToOrganizations />
        <PageHeading ref={headingRef}>Organization details</PageHeading>
      </div>
      <ReadUnavailable
        subject="Organization list"
        read={read}
        isShowingData
        focusRef={headingRef}
      />
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2 break-words">
            <span className="min-w-0 break-words">{organization.name}</span>
            {disabled && <Badge variant="secondary">Disabled</Badge>}
          </CardTitle>
          <CardDescription>
            {disabled
              ? 'This organization is disabled. Its owner can re-enable access from this page.'
              : 'Select this organization to load its scoped details and actions.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <p className="text-sm font-medium text-muted-foreground">Organization ID</p>
            <code className="break-all text-xs">{organization.id}</code>
          </div>
          <Button
            disabled={isPaused}
            onClick={() => {
              setSelectedOrganization(organization.id)
              window.location.reload()
            }}
          >
            Select organization
          </Button>
          {isPaused && <SelectionPaused />}
        </CardContent>
      </Card>
    </div>
  )
}
