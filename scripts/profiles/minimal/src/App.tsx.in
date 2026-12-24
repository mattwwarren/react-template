import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useMemo } from 'react'
import { BrowserRouter } from 'react-router-dom'
import { ErrorBoundary } from './components/shared/ErrorBoundary'

function App(): React.ReactElement {
  const queryClient = useMemo(() => new QueryClient(), [])

  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <main className="grid min-h-screen place-items-center bg-background px-6 py-12 text-foreground">
            <h1 className="max-w-4xl text-center text-4xl font-semibold tracking-tight sm:text-5xl">
              {document.title}
            </h1>
          </main>
        </BrowserRouter>
      </QueryClientProvider>
    </ErrorBoundary>
  )
}

export default App
