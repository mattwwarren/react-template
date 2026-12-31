import { Plus } from 'lucide-react'
import { useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Pagination } from '@/components/shared'
import { PageHeading } from '@/components/shared/PageHeading'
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
  const headingRef = useRef<HTMLHeadingElement>(null)

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <PageHeading ref={headingRef}>Users</PageHeading>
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
          <ReadUnavailable
            subject="User data"
            read={users}
            isShowingData={data !== undefined}
            focusRef={headingRef}
          />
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
