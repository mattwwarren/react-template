import type { ReactNode, Ref } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

interface GateCardProps {
  title: string
  description: string
  /** Announced as soon as it appears. */
  isFailure?: boolean
  /** Changes with each new failure, so a repeated one is announced again. */
  announcementKey?: number
  /** For a page that moves focus to this heading when the control the user was on goes away. */
  headingRef?: Ref<HTMLHeadingElement>
  children?: ReactNode
}

/** Stands in for a page whose organization access is unsettled, so it carries the page heading. */
export function GateCard({
  title,
  description,
  isFailure = false,
  announcementKey,
  headingRef,
  children,
}: GateCardProps): React.ReactElement {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {title}
          </h1>
        </CardTitle>
        <CardDescription key={announcementKey} role={isFailure ? 'alert' : undefined}>
          {description}
        </CardDescription>
      </CardHeader>
      {children && <CardContent>{children}</CardContent>}
    </Card>
  )
}
