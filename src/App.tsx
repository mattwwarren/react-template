import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { lazy, Suspense, useEffect, useMemo } from 'react'
import { BrowserRouter, Link, Outlet, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '@/auth'
import { isLocalOryMode, isLocalOryRegistrationEnabled } from '@/auth/oryConfig'
import { Layout } from '@/components/layout'
import { ErrorBoundary, LoadingSpinner } from '@/components/shared'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Toaster } from '@/components/ui/sonner'
import { ProtectedRoute } from '@/features/auth'
import { SocketProvider } from '@/realtime'

// Direct file imports for proper tree shaking (avoid barrel imports with lazy())
const DashboardPage = lazy(() => import('@/features/dashboard/DashboardPage'))
const UsersPage = lazy(() => import('@/features/users/UsersPage'))
const UserDetailPage = lazy(() => import('@/features/users/UserDetailPage'))
const OrganizationsPage = lazy(() => import('@/features/organizations/OrganizationsPage'))
const OrganizationDetailPage = lazy(() => import('@/features/organizations/OrganizationDetailPage'))
const DocumentsPage = lazy(() => import('@/features/documents/DocumentsPage'))
const NotFoundPage = lazy(() => import('@/features/not-found/NotFoundPage'))
const LoginPage = lazy(() => import('@/features/auth/LoginPage'))
const OryFlowPage = lazy(() => import('@/features/auth/OryFlowPage'))
const AuthCallback = lazy(() => import('@/features/auth/AuthCallback'))
const OryActivationPage = lazy(() => import('@/features/auth/OryActivationPage'))

function App(): React.ReactElement {
  // QueryClient created inside component with useMemo for React StrictMode safety.
  // StrictMode double-invokes component functions during development, so using useMemo
  // ensures we create a single stable QueryClient instance rather than creating two.
  const queryClient = useMemo(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 1000 * 60 * 5, // 5 minutes
            gcTime: 1000 * 60 * 10, // 10 minutes - garbage collection time
            refetchOnWindowFocus: false,
            retry: 3, // Retry failed requests up to 3 times
            retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 30000), // Exponential backoff
          },
        },
      }),
    []
  )

  // Cross-tab organization sync - reload page when org changes in another tab
  useEffect(() => {
    function handleStorageChange(e: StorageEvent) {
      if (e.key === 'selectedOrganizationId' && e.newValue !== e.oldValue) {
        window.location.reload()
      }
    }

    window.addEventListener('storage', handleStorageChange)
    return () => window.removeEventListener('storage', handleStorageChange)
  }, [])

  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <BrowserRouter>
            <Suspense
              fallback={
                <div className="flex h-screen items-center justify-center">
                  <LoadingSpinner />
                </div>
              }
            >
              <Routes>
                {/* Public routes - no layout, no auth required */}
                <Route>
                  <Route
                    path="/login"
                    element={
                      isLocalOryMode() ? <OryFlowPage key="login" mode="login" /> : <LoginPage />
                    }
                  />
                  {isLocalOryRegistrationEnabled() ? (
                    <Route
                      path="/registration"
                      element={<OryFlowPage key="registration" mode="registration" />}
                    />
                  ) : isLocalOryMode() ? (
                    <Route path="/registration" element={<RegistrationUnavailable />} />
                  ) : null}
                  {isLocalOryMode() ? (
                    <>
                      <Route
                        path="/recovery"
                        element={<OryActivationPage operation="recovery" />}
                      />
                      <Route
                        path="/settings"
                        element={<OryActivationPage operation="settings" />}
                      />
                    </>
                  ) : null}
                  <Route path="/auth/callback" element={<AuthCallback />} />
                </Route>

                {/* Protected routes - require authentication */}
                <Route
                  element={
                    <SocketProvider>
                      <Outlet />
                    </SocketProvider>
                  }
                >
                  <Route element={<ProtectedRoute />}>
                    <Route element={<Layout />}>
                      <Route path="/" element={<DashboardPage />} />
                      <Route path="/users" element={<UsersPage />} />
                      <Route path="/users/:id" element={<UserDetailPage />} />
                      <Route path="/organizations" element={<OrganizationsPage />} />
                      <Route path="/organizations/:id" element={<OrganizationDetailPage />} />
                      <Route path="/documents" element={<DocumentsPage />} />
                      <Route path="*" element={<NotFoundPage />} />
                    </Route>
                  </Route>
                </Route>
              </Routes>
            </Suspense>
          </BrowserRouter>
          <Toaster />
        </AuthProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  )
}

function RegistrationUnavailable(): React.ReactElement {
  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/40 p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <CardTitle>
            <h1>Registration unavailable</h1>
          </CardTitle>
          <CardDescription>
            This deployment accepts operator-issued invitations only.
          </CardDescription>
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

export default App
