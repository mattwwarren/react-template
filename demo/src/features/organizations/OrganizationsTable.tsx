import { Eye, MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import type React from 'react'
import { memo, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Organization } from '@/api/types'
import { DataTable, DeleteConfirmDialog } from '@/components/shared'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useDeleteOrganization, usePrefetchOrganization, useToast } from '@/hooks'
import { OrganizationDialog } from './OrganizationDialog'

interface OrganizationsTableProps {
  data: Organization[] | undefined
  isLoading: boolean
  /** Changes are refused, so only viewing is offered. */
  isReadOnly?: boolean
}

export function OrganizationsTable({
  data,
  isLoading,
  isReadOnly = false,
}: OrganizationsTableProps): React.ReactElement {
  const prefetchOrganization = usePrefetchOrganization()

  const columns = useMemo(
    () => [
      {
        header: 'Name',
        accessor: (org: Organization) => (
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to={`/organizations/${org.id}`}
              // The cap lets a long unbroken name wrap; a short one still breaks between words.
              className="max-w-32 font-medium break-words hover:underline sm:max-w-sm"
              onMouseEnter={() => prefetchOrganization(org.id)}
              onFocus={() => prefetchOrganization(org.id)}
            >
              {org.name}
            </Link>
            {!org.enabled && (
              <Badge variant="secondary" className="shrink-0">
                Disabled
              </Badge>
            )}
          </div>
        ),
      },
      {
        header: 'Members',
        accessor: (org: Organization) => (
          <Badge variant="secondary">
            {/* A disclosed list holds the caller at least, so an empty one was withheld. */}
            {!org.enabled || !org.users?.length
              ? 'Members unavailable'
              : `${org.users.length} members`}
          </Badge>
        ),
      },
      {
        header: 'Created',
        accessor: (org: Organization) => new Date(org.created_at).toLocaleDateString(),
      },
      {
        header: '',
        accessor: (org: Organization) => (
          <OrganizationActions organization={org} canChange={org.enabled && !isReadOnly} />
        ),
        className: 'w-[50px]',
      },
    ],
    [prefetchOrganization, isReadOnly]
  )

  return (
    <DataTable
      columns={columns}
      data={data}
      isLoading={isLoading}
      keyExtractor={(o) => o.id}
      emptyMessage="No organizations found"
    />
  )
}

const OrganizationActions = memo(function OrganizationActions({
  organization,
  canChange,
}: {
  organization: Organization
  canChange: boolean
}): React.ReactElement {
  const [isEditOpen, setIsEditOpen] = useState(false)
  const [isDeleteOpen, setIsDeleteOpen] = useState(false)
  const deleteMutation = useDeleteOrganization()
  const toast = useToast()

  const handleDelete = async (): Promise<void> => {
    try {
      await deleteMutation.mutateAsync(organization.id)
      toast.success('Organization deleted successfully')
      setIsDeleteOpen(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not delete organization')
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon">
            <MoreHorizontal className="h-4 w-4" />
            <span className="sr-only">Open menu</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <Link to={`/organizations/${organization.id}`}>
              <Eye className="mr-2 h-4 w-4" />
              View Details
            </Link>
          </DropdownMenuItem>
          {canChange && (
            <>
              <DropdownMenuItem onSelect={() => setIsEditOpen(true)}>
                <Pencil className="mr-2 h-4 w-4" />
                Edit
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => setIsDeleteOpen(true)}
                className="text-destructive-text focus:text-destructive-text-focus"
              >
                <Trash2 className="mr-2 h-4 w-4 text-destructive-text" />
                Delete
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {canChange && (
        <OrganizationDialog
          open={isEditOpen}
          onOpenChange={setIsEditOpen}
          organization={organization}
        />
      )}

      {canChange && (
        <DeleteConfirmDialog
          open={isDeleteOpen}
          onOpenChange={setIsDeleteOpen}
          title="Delete Organization"
          description={`Are you sure you want to delete ${organization.name}? This will remove all members and cannot be undone.`}
          onConfirm={handleDelete}
          isPending={deleteMutation.isPending}
        />
      )}
    </>
  )
})
