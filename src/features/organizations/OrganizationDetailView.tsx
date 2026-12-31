import { ArrowLeft, Pencil, Trash2, Users } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import type { Organization } from '@/api/types'
import { DeleteConfirmDialog } from '@/components/shared'
import { PageHeading } from '@/components/shared/PageHeading'
import { ReadUnavailable } from '@/components/shared/ReadUnavailable'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useDeleteOrganization, useToast } from '@/hooks'
import { isAccessDenial } from '@/hooks/useOrganizations'
import { MembersList } from './MembersList'
import { OrganizationDialog } from './OrganizationDialog'
import { OwnerAccessControls } from './OwnerAccessControls'

interface OrganizationDetailViewProps {
  organization: Organization
  /** The query the organization came from, which may since have failed to refetch. */
  read: React.ComponentProps<typeof ReadUnavailable>['read']
  /** Owned by the page, which moves focus here after retrying a failed first read. */
  headingRef: React.RefObject<HTMLHeadingElement | null>
  onRefusal: (message: string) => void
}

export function OrganizationDetailView({
  organization,
  read,
  headingRef,
  onRefusal,
}: OrganizationDetailViewProps): React.ReactElement {
  const navigate = useNavigate()
  const deleteMutation = useDeleteOrganization()
  const toast = useToast()
  const [isEditOpen, setIsEditOpen] = useState(false)
  const [isDeleteOpen, setIsDeleteOpen] = useState(false)
  const [status, setStatus] = useState('')

  const handleDelete = async (): Promise<void> => {
    try {
      await deleteMutation.mutateAsync(organization.id)
      toast.success('Organization deleted successfully')
      navigate('/organizations')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not delete organization')
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <Button variant="ghost" size="icon" className="shrink-0" asChild>
            <Link to="/organizations" aria-label="Back to organizations">
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>
          <div className="min-w-0">
            <PageHeading ref={headingRef}>{organization.name}</PageHeading>
            <p className="text-muted-foreground">
              {organization.enabled && organization.users
                ? `${organization.users.length} members`
                : organization.enabled
                  ? 'Member list unavailable'
                  : 'Member access is disabled'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!organization.enabled && <Badge variant="secondary">Disabled</Badge>}
          <OwnerAccessControls
            organization={organization}
            isRefreshing={read.isFetching}
            isUnverified={read.isError}
            isDenied={isAccessDenial(read.error)}
            headingRef={headingRef}
            announce={setStatus}
            onRefusal={onRefusal}
          />
          {organization.enabled && (
            <>
              <Button variant="outline" onClick={() => setIsEditOpen(true)}>
                <Pencil className="mr-2 h-4 w-4" />
                Edit
              </Button>
              <Button variant="destructive" onClick={() => setIsDeleteOpen(true)}>
                <Trash2 className="mr-2 h-4 w-4" />
                Delete
              </Button>
            </>
          )}
        </div>
      </div>

      <ReadUnavailable
        subject="Organization details"
        read={read}
        isShowingData
        focusRef={headingRef}
      />

      <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Organization Information</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <p className="text-sm font-medium text-muted-foreground">Name</p>
              <p className="break-words">{organization.name}</p>
            </div>
            <div>
              <p className="text-sm font-medium text-muted-foreground">ID</p>
              <code className="break-all text-xs">{organization.id}</code>
            </div>
            <div>
              <p className="text-sm font-medium text-muted-foreground">Created</p>
              <p>{new Date(organization.created_at).toLocaleDateString()}</p>
            </div>
            <div>
              <p className="text-sm font-medium text-muted-foreground">Updated</p>
              <p>{new Date(organization.updated_at).toLocaleDateString()}</p>
            </div>
          </CardContent>
        </Card>

        {organization.enabled && (
          <Card className="min-w-0 md:col-span-2">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Users className="h-5 w-5" />
                Members
              </CardTitle>
              <CardDescription>Users who belong to this organization</CardDescription>
            </CardHeader>
            <CardContent>
              {organization.users ? (
                <MembersList members={organization.users} />
              ) : (
                <p className="text-sm text-muted-foreground">Member list unavailable</p>
              )}
            </CardContent>
          </Card>
        )}
      </div>

      <p role="status" aria-live="polite" className="break-words">
        {status}
      </p>
      <OrganizationDialog
        open={isEditOpen}
        onOpenChange={setIsEditOpen}
        organization={organization}
      />
      <DeleteConfirmDialog
        open={isDeleteOpen}
        onOpenChange={setIsDeleteOpen}
        title="Delete Organization"
        description={`Are you sure you want to delete ${organization.name}? This will remove all members and cannot be undone.`}
        onConfirm={handleDelete}
        isPending={deleteMutation.isPending}
      />
    </div>
  )
}
