import { ArrowLeft, Pencil, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ApiError } from '@/api'
import { GateCard } from '@/components/layout/GateCard'
import { DeleteConfirmDialog } from '@/components/shared'
import { PageHeading } from '@/components/shared/PageHeading'
import { ReadUnavailable } from '@/components/shared/ReadUnavailable'
import { RetryButton } from '@/components/shared/RetryButton'
import { useHeldRetry } from '@/components/shared/useHeldRetry'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { useDeleteUser, useToast, useUser } from '@/hooks'
import { UserDialog } from './UserDialog'

function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404
}

function BackToUsers(): React.ReactElement {
  return (
    <Button variant="ghost" size="icon" className="shrink-0" asChild>
      <Link to="/users" aria-label="Back to users">
        <ArrowLeft className="h-4 w-4" />
      </Link>
    </Button>
  )
}

export function UserDetailPage(): React.ReactElement {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const userQuery = useUser(id ?? '')
  const { data: user, isLoading } = userQuery
  const deleteMutation = useDeleteUser()
  const toast = useToast()

  const [isEditOpen, setIsEditOpen] = useState(false)
  const [isDeleteOpen, setIsDeleteOpen] = useState(false)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const retry = useHeldRetry(
    {
      isError: userQuery.isError,
      isFetching: userQuery.isFetching,
      error: userQuery.error,
      errorUpdateCount: userQuery.errorUpdateCount,
      // A retry that finds no user has its answer too: the not-found view takes this one's place.
      refetch: async () => {
        const { isSuccess, error } = await userQuery.refetch()
        return { isSuccess: isSuccess || isNotFound(error) }
      },
    },
    headingRef
  )

  const handleDelete = (): void => {
    if (!id) return
    deleteMutation.mutate(id, {
      onSuccess: () => {
        toast.success('User deleted successfully')
        navigate('/users')
      },
      onError: (error) => {
        toast.error(error.message)
      },
    })
  }

  // Checked first: while a retry runs, the query is back to pending and must not replace this.
  if (retry.isRetrying || (!user && userQuery.isError && !isNotFound(userQuery.error))) {
    return (
      <div className="space-y-6">
        <BackToUsers />
        <GateCard
          title="User details unavailable"
          description={
            retry.error instanceof Error ? retry.error.message : 'Could not load user details.'
          }
          isFailure
          announcementKey={userQuery.errorUpdateCount}
        >
          <RetryButton retry={retry} />
        </GateCard>
      </div>
    )
  }

  if (isLoading) {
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

  if (!user) {
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-4">
          <BackToUsers />
          <PageHeading ref={headingRef}>User not found</PageHeading>
        </div>
        <Card>
          <CardContent className="py-8">
            <p className="text-center text-muted-foreground">
              The user you’re looking for does not exist or has been deleted.
            </p>
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <BackToUsers />
          <div className="min-w-0 break-words">
            <PageHeading ref={headingRef}>{user.name}</PageHeading>
            <p className="text-muted-foreground">{user.email}</p>
          </div>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setIsEditOpen(true)}>
            <Pencil className="mr-2 h-4 w-4" />
            Edit
          </Button>
          <Button variant="destructive" onClick={() => setIsDeleteOpen(true)}>
            <Trash2 className="mr-2 h-4 w-4" />
            Delete
          </Button>
        </div>
      </div>

      <ReadUnavailable
        subject="User details"
        read={userQuery}
        isShowingData
        focusRef={headingRef}
      />

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>User Information</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <p className="text-sm font-medium text-muted-foreground">Name</p>
              <p className="break-words">{user.name}</p>
            </div>
            <div>
              <p className="text-sm font-medium text-muted-foreground">Email</p>
              <p className="break-words">{user.email}</p>
            </div>
            <div>
              <p className="text-sm font-medium text-muted-foreground">ID</p>
              <code className="text-xs">{user.id}</code>
            </div>
            <div>
              <p className="text-sm font-medium text-muted-foreground">Created</p>
              <p>{new Date(user.created_at).toLocaleDateString()}</p>
            </div>
            <div>
              <p className="text-sm font-medium text-muted-foreground">Updated</p>
              <p>{new Date(user.updated_at).toLocaleDateString()}</p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Organizations</CardTitle>
            <CardDescription>Memberships for this user</CardDescription>
          </CardHeader>
          <CardContent>
            {user.organizations && user.organizations.length > 0 ? (
              <div className="space-y-2">
                {user.organizations.map((org) => (
                  <div
                    key={org.id}
                    className="flex items-center justify-between gap-2 rounded-md border p-3"
                  >
                    <Link
                      to={`/organizations/${org.id}`}
                      className="min-w-0 break-words font-medium hover:underline"
                    >
                      {org.name}
                    </Link>
                    <Badge variant="secondary">Member</Badge>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No organization memberships</p>
            )}
          </CardContent>
        </Card>
      </div>

      <UserDialog open={isEditOpen} onOpenChange={setIsEditOpen} user={user} />

      <DeleteConfirmDialog
        open={isDeleteOpen}
        onOpenChange={setIsDeleteOpen}
        title="Delete User"
        description={`Are you sure you want to delete ${user.name}? This action cannot be undone.`}
        onConfirm={handleDelete}
        isPending={deleteMutation.isPending}
      />
    </div>
  )
}

export default UserDetailPage
