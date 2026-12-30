import type { ReactNode } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

interface GateCardProps {
  title: string
  description: string
  /** Announced as soon as it appears. */
  isFailure?: boolean
  children?: ReactNode
}

/** Stands in for a page whose organization access is unsettled, so it carries the page heading. */
export function GateCard({
  title,
  description,
  isFailure = false,
  children,
}: GateCardProps): React.ReactElement {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h1>{title}</h1>
        </CardTitle>
        <CardDescription role={isFailure ? 'alert' : undefined}>{description}</CardDescription>
      </CardHeader>
      {children && <CardContent>{children}</CardContent>}
    </Card>
  )
}
