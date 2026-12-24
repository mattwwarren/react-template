import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

interface OryNoticePageProps {
  title: string
  message: string
}

/** A public dead end with fixed wording and one way back to sign in. */
export function OryNoticePage({ title, message }: OryNoticePageProps): React.ReactElement {
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    heading.current?.focus()
  }, [])

  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/40 p-4">
      <Card className="w-full min-w-0 max-w-md break-words">
        <CardHeader className="text-center">
          <CardTitle>
            <h1 ref={heading} tabIndex={-1} className="focus:outline-none">
              {title}
            </h1>
          </CardTitle>
          <CardDescription>{message}</CardDescription>
        </CardHeader>
        <CardContent className="text-center">
          <Link
            className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline"
            to="/login"
          >
            Return to sign in
          </Link>
        </CardContent>
      </Card>
    </main>
  )
}

export default OryNoticePage
