import { ArrowLeft, Pencil, Trash2, Users } from 'lucide-react'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import type { Organization } from '@/api/types'
import { DeleteConfirmDialog } from '@/components/shared'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import {
  useDeleteOrganization,
  useDisableOrganization,
  useEnableOrganization,
  useOrganization,
  useOrganizationDiscovery,
  useToast,
} from '@/hooks'
import {
  getSelectedOrganization,
  setSelectedOrganization,
  subscribeSelectedOrganization,
} from '@/lib/organization'
import { MembersList } from './MembersList'
import { OrganizationDialog } from './OrganizationDialog'

function OrganizationCard({ organization }: { organization: Organization }): React.ReactElement {
  const disabled = !organization.enabled
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          {organization.name}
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
          onClick={() => {
            setSelectedOrganization(organization.id)
            window.location.reload()
          }}
        >
          Select organization
        </Button>
      </CardContent>
    </Card>
  )
}

export function OrganizationDetailPage(): React.ReactElement {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const selectedId = useSyncExternalStore(
    subscribeSelectedOrganization,
    getSelectedOrganization,
    () => null
  )
  const detail = useOrganization(id ?? '')
  const discovery = useOrganizationDiscovery()
  const deleteMutation = useDeleteOrganization()
  const disableMutation = useDisableOrganization()
  const enableMutation = useEnableOrganization()
  const toast = useToast()

  const [isEditOpen, setIsEditOpen] = useState(false)
  const [isDeleteOpen, setIsDeleteOpen] = useState(false)
  const [isDisableOpen, setIsDisableOpen] = useState(false)
  const [status, setStatus] = useState('')
  const disableTriggerRef = useRef<HTMLButtonElement>(null)
  const enableTriggerRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!isDisableOpen || !detail.data) return
    if (detail.data.caller_role === 'owner' && detail.data.enabled === true) return
    setIsDisableOpen(false)
    setStatus(
      disableMutation.error?.message ??
        'Organization owner access changed. Check current permissions.'
    )
  }, [detail.data, disableMutation.error, isDisableOpen])

  const handleDelete = async (): Promise<void> => {
    if (!id) return
    try {
      await deleteMutation.mutateAsync(id)
      toast.success('Organization deleted successfully')
      navigate('/organizations')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not delete organization')
    }
  }

  const handleDisable = async (): Promise<void> => {
    if (!id) return
    try {
      await disableMutation.mutateAsync(id)
      setIsDisableOpen(false)
      setStatus(`${detail.data?.name ?? 'Organization'} disabled.`)
      toast.success('Organization disabled')
    } catch {
      // The shared confirmation renders the server's error message inline.
    }
  }

  const handleEnable = async (): Promise<void> => {
    if (!id) return
    setStatus('')
    try {
      await enableMutation.mutateAsync(id)
      setStatus(`${detail.data?.name ?? 'Organization'} re-enabled.`)
      toast.success('Organization re-enabled')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not re-enable organization')
    }
  }

  if (!id) {
    return <h1 className="text-3xl font-bold">Organization not found</h1>
  }

  if (selectedId !== id) {
    if (discovery.isLoading) {
      return (
        <div className="space-y-6">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-48" />
        </div>
      )
    }
    if (discovery.isError) {
      return (
        <Card>
          <CardHeader>
            <CardTitle>Organization details unavailable</CardTitle>
            <CardDescription>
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
      return (
        <div className="space-y-6">
          <Button variant="ghost" size="icon" asChild>
            <Link to="/organizations" aria-label="Back to organizations">
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>
          <h1 className="text-3xl font-bold">Organization not found</h1>
        </div>
      )
    }
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" asChild>
            <Link to="/organizations" aria-label="Back to organizations">
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>
          <h1 className="text-3xl font-bold tracking-tight">Organization details</h1>
        </div>
        <OrganizationCard organization={organization} />
      </div>
    )
  }

  if (detail.isLoading || detail.isFetching) {
    return (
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

  if (detail.isError) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Organization details unavailable</CardTitle>
          <CardDescription>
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

  const organization = detail.data
  if (!organization || organization.id !== id) {
    return <h1 className="text-3xl font-bold">Organization not found</h1>
  }

  const isOwner = organization.caller_role === 'owner'
  const showDisable = isOwner && organization.enabled === true
  const showEnable = isOwner && organization.enabled === false

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" asChild>
            <Link to="/organizations" aria-label="Back to organizations">
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>
          <div className="min-w-0">
            <h1 className="break-words text-3xl font-bold tracking-tight">{organization.name}</h1>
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
          {showDisable && (
            <Button
              ref={disableTriggerRef}
              variant="destructive"
              onClick={() => setIsDisableOpen(true)}
            >
              Disable organization
            </Button>
          )}
          {showEnable && (
            <Button
              ref={enableTriggerRef}
              onClick={() => void handleEnable()}
              disabled={enableMutation.isPending}
            >
              {enableMutation.isPending ? 'Re-enabling...' : 'Re-enable organization'}
            </Button>
          )}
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

      <Card>
        <CardHeader>
          <CardTitle>Organization Information</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <p className="text-sm font-medium text-muted-foreground">Name</p>
            <p>{organization.name}</p>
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
        <Card>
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

      {status && (
        <p role="status" aria-live="polite">
          {status}
        </p>
      )}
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
      <DeleteConfirmDialog
        open={isDisableOpen}
        onOpenChange={setIsDisableOpen}
        title="Disable organization"
        description={`Disabling ${organization.name} will prevent members from accessing its resources. Data and memberships will be kept. Enabled owners can still find and re-enable the organization.`}
        confirmLabel="Disable organization"
        pendingLabel="Disabling..."
        onConfirm={handleDisable}
        isPending={disableMutation.isPending}
        error={disableMutation.error?.message ?? null}
        returnFocusRef={showEnable ? enableTriggerRef : disableTriggerRef}
      />
    </div>
  )
}

export default OrganizationDetailPage
