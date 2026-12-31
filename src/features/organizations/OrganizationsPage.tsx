import { Plus } from 'lucide-react'
import { useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Pagination } from '@/components/shared'
import { PageHeading } from '@/components/shared/PageHeading'
import { ReadUnavailable } from '@/components/shared/ReadUnavailable'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useIsSelectionDisabled, useOrganizations } from '@/hooks'
import { getPaginationParams } from '@/lib/utils'
import { OrganizationDialog } from './OrganizationDialog'
import { OrganizationsTable } from './OrganizationsTable'

export function OrganizationsPage(): React.ReactElement {
  const [searchParams] = useSearchParams()
  const { page, size } = getPaginationParams(searchParams)

  const organizations = useOrganizations({ page, size })
  const { data, isLoading } = organizations
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const isSelectionDisabled = useIsSelectionDisabled()
  const headingRef = useRef<HTMLHeadingElement>(null)

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <PageHeading ref={headingRef}>Organizations</PageHeading>
          <p className="text-muted-foreground">Manage organizations and their members</p>
        </div>
        <Button
          disabled={isSelectionDisabled}
          aria-describedby={isSelectionDisabled ? 'organization-changes-blocked' : undefined}
          onClick={() => setIsCreateOpen(true)}
        >
          <Plus className="mr-2 h-4 w-4" />
          Create Organization
        </Button>
      </div>
      {isSelectionDisabled && (
        <p id="organization-changes-blocked" className="text-sm text-muted-foreground">
          Your selected organization is disabled. Choose another organization from the header to
          create or change organizations.
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>All Organizations</CardTitle>
          <CardDescription>A list of all organizations in the system</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <ReadUnavailable
            subject="Organization data"
            read={organizations}
            isShowingData={data !== undefined}
            focusRef={headingRef}
          />
          {(data || !organizations.isError) && (
            <OrganizationsTable
              data={data?.items}
              isLoading={isLoading}
              isReadOnly={isSelectionDisabled}
            />
          )}
          {data && data.pages > 1 && (
            <Pagination total={data.total} page={data.page} size={data.size} pages={data.pages} />
          )}
        </CardContent>
      </Card>

      <OrganizationDialog open={isCreateOpen} onOpenChange={setIsCreateOpen} />
    </div>
  )
}

export default OrganizationsPage
