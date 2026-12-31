import { Activity, Building2, FileText, Users } from 'lucide-react'
import { useRef } from 'react'
import { PageHeading } from '@/components/shared/PageHeading'
import { ReadUnavailable } from '@/components/shared/ReadUnavailable'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useOrganizations, useUsers } from '@/hooks'
import { StatsCard } from './StatsCard'

export function DashboardPage(): React.ReactElement {
  // Fetch minimal data (page: 1, size: 1) - we only need the total count from the response
  // This avoids fetching unnecessary user/org objects for dashboard stats
  const usersQuery = useUsers({ page: 1, size: 1 })
  const organizationsQuery = useOrganizations({ page: 1, size: 1 })
  const headingRef = useRef<HTMLHeadingElement>(null)

  return (
    <div className="space-y-6">
      <div>
        <PageHeading ref={headingRef}>Dashboard</PageHeading>
        <p className="text-muted-foreground">Overview of your application</p>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <StatsCard
          title="Total Users"
          value={usersQuery.data?.total}
          icon={Users}
          description="Active users in the system"
          isLoading={usersQuery.isLoading}
          isUnavailable={usersQuery.isError && !usersQuery.data}
        />
        <StatsCard
          title="Discoverable organizations"
          value={organizationsQuery.data?.total}
          icon={Building2}
          description="Includes disabled organizations available to owners"
          isLoading={organizationsQuery.isLoading}
          isUnavailable={organizationsQuery.isError && !organizationsQuery.data}
        />
        <StatsCard title="Documents" value={0} icon={FileText} description="Uploaded documents" />
        <StatsCard title="Activity" value={0} icon={Activity} description="Recent actions" />
      </div>

      <ReadUnavailable
        subject="User data"
        read={usersQuery}
        isShowingData={usersQuery.data !== undefined}
        focusRef={headingRef}
      />
      <ReadUnavailable
        subject="Organization data"
        read={organizationsQuery}
        isShowingData={organizationsQuery.data !== undefined}
        focusRef={headingRef}
      />

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Recent Activity</CardTitle>
            <CardDescription>Latest updates across the platform</CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">Activity feed coming soon...</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Quick Actions</CardTitle>
            <CardDescription>Common tasks and shortcuts</CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">Quick actions coming soon...</p>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

export default DashboardPage
