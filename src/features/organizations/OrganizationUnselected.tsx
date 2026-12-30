import { ArrowLeft } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { Organization } from '@/api/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { setSelectedOrganization } from '@/lib/organization'

export function BackToOrganizations(): React.ReactElement {
  return (
    <Button variant="ghost" size="icon" asChild>
      <Link to="/organizations" aria-label="Back to organizations">
        <ArrowLeft className="h-4 w-4" />
      </Link>
    </Button>
  )
}

/** Discovery metadata for an organization that is not selected, with no scoped requests. */
export function OrganizationUnselected({
  organization,
}: {
  organization: Organization
}): React.ReactElement {
  const disabled = !organization.enabled
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <BackToOrganizations />
        <h1 className="text-3xl font-bold tracking-tight">Organization details</h1>
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2 break-words">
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
    </div>
  )
}
