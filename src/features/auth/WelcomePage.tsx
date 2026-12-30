import { type Ref, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '@/auth'
import { UserMenu } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

/**
 * Onboarding page for users with zero organizations.
 * Shown when user logs in but has no organizations yet.
 */
export function WelcomePage({
  titleRef,
}: {
  /** Takes focus when the picker's retry finds no organization. */
  titleRef?: Ref<HTMLDivElement>
}): React.ReactElement {
  const navigate = useNavigate()
  const auth = useAuth()
  const wasAuthenticatedRef = useRef(auth.isAuthenticated)

  useEffect(() => {
    if (auth.isAuthenticated) {
      wasAuthenticatedRef.current = true
      return
    }
    if (wasAuthenticatedRef.current && !auth.isLoading) navigate('/login', { replace: true })
  }, [auth.isAuthenticated, auth.isLoading, navigate])

  return (
    <div className="relative flex min-h-screen items-center justify-center p-4">
      <div className="fixed right-4 top-4 z-20">
        <UserMenu />
      </div>
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle
            ref={titleRef}
            tabIndex={-1}
            className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Welcome!
          </CardTitle>
          <CardDescription>
            Let's get you started by creating your first organization
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Organizations help you manage teams, projects, and resources. You'll need to create one
            to get started.
          </p>
          <Button className="w-full" onClick={() => navigate('/organizations/create')}>
            Create Your First Organization
          </Button>
        </CardContent>
      </Card>
    </div>
  )
}
