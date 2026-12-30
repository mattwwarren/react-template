import { Plus } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Pagination } from '@/components/shared'
import { ReadUnavailable } from '@/components/shared/ReadUnavailable'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useUsers } from '@/hooks'
import { getPaginationParams } from '@/lib/utils'
import { UserDialog } from './UserDialog'
import { UsersTable } from './UsersTable'

export function UsersPage(): React.ReactElement {
  const [searchParams] = useSearchParams()
  const { page, size } = getPaginationParams(searchParams)

  const users = useUsers({ page, size })
  const { data, isLoading } = users
  const [isCreateOpen, setIsCreateOpen] = useState(false)

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Users</h1>
          <p className="text-muted-foreground">Manage user accounts</p>
        </div>
        <Button onClick={() => setIsCreateOpen(true)}>
          <Plus className="mr-2 h-4 w-4" />
          Create User
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>All Users</CardTitle>
          <CardDescription>A list of all users in the system</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {users.isError && (
            <ReadUnavailable
              subject="User data"
              error={users.error}
              onRetry={() => void users.refetch()}
            />
          )}
          {(data || !users.isError) && <UsersTable data={data?.items} isLoading={isLoading} />}
          {data && data.pages > 1 && (
            <Pagination total={data.total} page={data.page} size={data.size} pages={data.pages} />
          )}
        </CardContent>
      </Card>

      <UserDialog open={isCreateOpen} onOpenChange={setIsCreateOpen} />
    </div>
  )
}

export default UsersPage
