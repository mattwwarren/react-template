import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render } from '@testing-library/react'
import { type ReactElement, type ReactNode, Suspense, startTransition } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { components } from '@/api/generated/types'

type SocketEventHandler = (...args: unknown[]) => void

const mockSocket = {
  on: vi.fn(),
  off: vi.fn(),
  disconnect: vi.fn(),
  connect: vi.fn(),
  connected: false,
  id: 'test-socket-id',
}

vi.mock('socket.io-client', () => ({
  io: vi.fn(() => mockSocket),
}))

const mockUseAuth = vi.fn()

vi.mock('@/auth', () => ({
  useAuth: () => mockUseAuth(),
}))

import { SocketProvider } from '../SocketContext'
import { useTaskEvents } from '../useTaskEvents'

type TaskCompletedEvent = components['schemas']['TaskCompletedEvent']
const NEVER_RESOLVES = new Promise<never>(() => {})

function SuspenseTaskEvents({
  onCompleted,
  suspend,
}: {
  onCompleted: (event: TaskCompletedEvent) => void
  suspend: boolean
}): ReactElement | null {
  useTaskEvents({ onCompleted })
  if (suspend) throw NEVER_RESOLVES
  return null
}

function createTestQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  })
}

function createWrapper(queryClient?: QueryClient) {
  const qc = queryClient ?? createTestQueryClient()
  return function Wrapper({ children }: { children: ReactNode }): ReactElement {
    return (
      <QueryClientProvider client={qc}>
        <SocketProvider>{children}</SocketProvider>
      </QueryClientProvider>
    )
  }
}

function renderWithSocket(ui: ReactElement, queryClient?: QueryClient) {
  const qc = queryClient ?? createTestQueryClient()
  const Wrapper = createWrapper(qc)
  return { ...render(ui, { wrapper: Wrapper }), queryClient: qc }
}

function getRegisteredHandler(eventName: string): SocketEventHandler {
  const calls = [...mockSocket.on.mock.calls].reverse()
  const call = calls.find((c: [string, SocketEventHandler]) => c[0] === eventName)
  if (!call) {
    throw new Error(`No handler registered for event "${eventName}"`)
  }
  return call[1] as SocketEventHandler
}

describe('useTaskEvents callback commit safety', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockSocket.on.mockReset()
    mockSocket.off.mockReset()
    mockSocket.disconnect.mockReset()
    mockSocket.connected = true
    mockUseAuth.mockReturnValue({
      isAuthenticated: true,
      isLoading: false,
      user: { id: '1', email: 'test@example.com', name: 'Test' },
      error: null,
      login: vi.fn(),
      logout: vi.fn(),
    })
  })

  it('keeps callbacks from the last committed render when a new render suspends', () => {
    const committedCallback = vi.fn()
    const uncommittedCallback = vi.fn()
    const event: TaskCompletedEvent = {
      task_id: 'suspended-1',
      task_name: 'suspended-task',
      result_url: null,
      tenant_id: 'org1',
    }

    const { rerender } = renderWithSocket(
      <Suspense fallback={null}>
        <SuspenseTaskEvents onCompleted={committedCallback} suspend={false} />
      </Suspense>
    )
    const handler = getRegisteredHandler('task_completed')

    act(() => {
      startTransition(() => {
        rerender(
          <Suspense fallback={null}>
            <SuspenseTaskEvents onCompleted={uncommittedCallback} suspend />
          </Suspense>
        )
      })
    })

    act(() => handler(event))

    expect(committedCallback).toHaveBeenCalledWith(event)
    expect(uncommittedCallback).not.toHaveBeenCalled()
  })
})
