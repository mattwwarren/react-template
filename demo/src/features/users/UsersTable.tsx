import { Eye, MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import type React from 'react'
import { memo, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type { User } from '@/api/types'
import { DataTable, DeleteConfirmDialog } from '@/components/shared'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useDeleteUser, usePrefetchUser, useToast } from '@/hooks'
import { UserDialog } from './UserDialog'

interface UsersTableProps {
  data: User[] | undefined
  isLoading: boolean
}

export function UsersTable({ data, isLoading }: UsersTableProps): React.ReactElement {
  const prefetchUser = usePrefetchUser()

  const columns = useMemo(
    () => [
      {
        header: 'Name',
        accessor: (user: User) => (
          <Link
            to={`/users/${user.id}`}
            className="font-medium hover:underline"
            onMouseEnter={() => prefetchUser(user.id)}
            onFocus={() => prefetchUser(user.id)}
          >
            {user.name}
          </Link>
        ),
      },
      {
        header: 'Email',
        accessor: (user: User) => user.email,
      },
      {
        header: 'Organizations',
        accessor: (user: User) => (
          <div className="flex flex-wrap gap-1">
            {user.organizations?.slice(0, 3).map((org) => (
              <Badge key={org.id} variant="secondary">
                {org.name}
              </Badge>
            ))}
            {(user.organizations?.length ?? 0) > 3 && (
              <Badge variant="outline">+{(user.organizations?.length ?? 0) - 3}</Badge>
            )}
          </div>
        ),
      },
      {
        header: '',
        accessor: (user: User) => <UserActions user={user} />,
        className: 'w-[50px]',
      },
    ],
    [prefetchUser]
  )

  return (
    <DataTable
      columns={columns}
      data={data}
      isLoading={isLoading}
      keyExtractor={(u) => u.id}
      emptyMessage="No users found"
    />
  )
}

const UserActions = memo(function UserActions({ user }: { user: User }): React.ReactElement {
  const [isEditOpen, setIsEditOpen] = useState(false)
  const [isDeleteOpen, setIsDeleteOpen] = useState(false)
  const deleteMutation = useDeleteUser()
  const toast = useToast()

  const handleDelete = (): void => {
    deleteMutation.mutate(user.id, {
      onSuccess: () => {
        toast.success('User deleted successfully')
        setIsDeleteOpen(false)
      },
      onError: (error) => {
        toast.error(error.message)
      },
    })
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
            <Link to={`/users/${user.id}`}>
              <Eye className="mr-2 h-4 w-4" />
              View Details
            </Link>
          </DropdownMenuItem>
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
        </DropdownMenuContent>
      </DropdownMenu>

      <UserDialog open={isEditOpen} onOpenChange={setIsEditOpen} user={user} />

      <DeleteConfirmDialog
        open={isDeleteOpen}
        onOpenChange={setIsDeleteOpen}
        title="Delete User"
        description={`Are you sure you want to delete ${user.name}? This action cannot be undone.`}
        onConfirm={handleDelete}
        isPending={deleteMutation.isPending}
      />
    </>
  )
})
