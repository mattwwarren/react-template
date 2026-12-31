import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, renderHook, screen } from '@testing-library/react'
import type { ReactElement, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  taskCompletedEvent,
  taskFailedEvent,
  taskProgressEvent,
  taskStatusChangedEvent,
} from './taskEventFixtures'

type SocketEventHandler = (...args: unknown[]) => void

const mockSocket = {
  on: vi.fn(),
  off: vi.fn(),
  disconnect: vi.fn(),
  connect: vi.fn(),
  connected: false,
  id: 'test-socket-id',
}

vi.mock('socket.io-client', () => ({ io: vi.fn(() => mockSocket) }))

const mockUseAuth = vi.fn()

vi.mock('@/auth', () => ({ useAuth: () => mockUseAuth() }))

import { io } from 'socket.io-client'
import { clearSelectedOrganization } from '@/lib/organization'
import { SocketProvider } from '../SocketContext'
import { useSocket } from '../useSocket'
import { useTaskEvents } from '../useTaskEvents'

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
  return { ...render(ui, { wrapper: createWrapper(qc) }), queryClient: qc }
}

function getRegisteredHandler(eventName: string): SocketEventHandler {
  const call = [...mockSocket.on.mock.calls]
    .reverse()
    .find((entry: [string, SocketEventHandler]) => entry[0] === eventName)
  if (!call) throw new Error(`No handler registered for event "${eventName}"`)
  return call[1] as SocketEventHandler
}

const taskEventCases = [
  {
    eventName: 'task_status_changed',
    event: taskStatusChangedEvent,
    callback: 'onStatusChange',
    invalidatesTasks: true,
  },
  {
    eventName: 'task_progress',
    event: taskProgressEvent,
    callback: 'onProgress',
    invalidatesTasks: false,
  },
  {
    eventName: 'task_completed',
    event: taskCompletedEvent,
    callback: 'onCompleted',
    invalidatesTasks: true,
  },
  {
    eventName: 'task_failed',
    event: taskFailedEvent,
    callback: 'onFailed',
    invalidatesTasks: true,
  },
] as const

const authState = {
  isAuthenticated: true,
  isLoading: false,
  user: { id: '1', email: 'test@example.com', name: 'Test' },
  error: null,
  login: vi.fn(),
  logout: vi.fn(),
}

describe('SocketProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockSocket.connected = false
    localStorage.clear()
    mockUseAuth.mockReturnValue(authState)
  })

  it('connects only when authenticated and disconnects on logout and unmount', () => {
    const { rerender, unmount } = renderWithSocket(<TestConsumer />)
    expect(io).toHaveBeenCalledTimes(1)

    mockUseAuth.mockReturnValue({ ...authState, isAuthenticated: false, user: null })
    rerender(<TestConsumer />)
    expect(mockSocket.disconnect).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('socket-status')).toHaveTextContent('disconnected')

    mockUseAuth.mockReturnValue(authState)
    rerender(<TestConsumer />)
    unmount()
    expect(mockSocket.disconnect).toHaveBeenCalledTimes(2)
  })

  it('does not create a socket connection when user is not authenticated', () => {
    mockUseAuth.mockReturnValue({ ...authState, isAuthenticated: false, user: null })
    renderWithSocket(<TestConsumer />)

    expect(io).not.toHaveBeenCalled()
    expect(screen.getByTestId('socket-status')).toHaveTextContent('disconnected')
  })

  it('registers connection listeners', () => {
    renderWithSocket(<TestConsumer />)
    const registered = mockSocket.on.mock.calls.map(([event]: [string]) => event)

    expect(registered).toEqual(expect.arrayContaining(['connect', 'connect_error', 'disconnect']))
  })
})

describe('SocketProvider URL precedence', () => {
  let unmountFreshProvider: (() => void) | undefined

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mockUseAuth.mockReturnValue(authState)
  })

  afterEach(() => {
    unmountFreshProvider?.()
    unmountFreshProvider = undefined
    clearSelectedOrganization()
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it.each([
    { dev: true, apiUrl: undefined, wsUrl: undefined, expected: 'http://localhost:8000' },
    { dev: true, apiUrl: '', wsUrl: '', expected: 'http://localhost:8000' },
    {
      dev: true,
      apiUrl: 'https://api.example.test/v1',
      wsUrl: '',
      expected: 'https://api.example.test/v1',
    },
    {
      dev: true,
      apiUrl: 'https://api.example.test/v1',
      wsUrl: 'wss://socket.example.test/realtime',
      expected: 'wss://socket.example.test/realtime',
    },
    { dev: false, apiUrl: '/api', wsUrl: '', expected: window.location.origin },
    { dev: false, apiUrl: 'api/v1', wsUrl: '', expected: window.location.origin },
    { dev: false, apiUrl: '', wsUrl: '', expected: window.location.origin },
    { dev: false, apiUrl: undefined, wsUrl: undefined, expected: window.location.origin },
    {
      dev: false,
      apiUrl: 'https://api.example.test:8443/v1',
      wsUrl: '',
      expected: 'https://api.example.test:8443',
    },
    {
      dev: false,
      apiUrl: '/api',
      wsUrl: 'wss://socket.example.test/realtime',
      expected: 'wss://socket.example.test/realtime',
    },
  ])(
    'uses $expected when DEV is $dev, API URL is $apiUrl and WS URL is $wsUrl',
    async ({ dev, apiUrl, wsUrl, expected }) => {
      vi.stubEnv('DEV', dev)
      vi.stubEnv('VITE_API_URL', apiUrl)
      vi.stubEnv('VITE_WS_URL', wsUrl)
      vi.resetModules()
      const { SocketProvider: FreshSocketProvider } = await import('../SocketContext')
      const view = render(
        <FreshSocketProvider>
          <span />
        </FreshSocketProvider>
      )
      unmountFreshProvider = view.unmount

      expect(io).toHaveBeenCalledTimes(1)
      expect(io).toHaveBeenCalledWith(
        expected,
        expect.objectContaining({
          path: '/ws/socket.io/',
          withCredentials: true,
          transports: ['websocket', 'polling'],
        })
      )
      const call = vi.mocked(io).mock.calls[0]
      if (!call) throw new Error('Expected a Socket.IO call')
      expect(call[1]).not.toHaveProperty('auth')
      expect(call[1]).not.toHaveProperty('token')
      expect(call[1]).not.toHaveProperty('extraHeaders')
    }
  )
})

describe('useSocket', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUseAuth.mockReturnValue(authState)
  })

  it('returns null outside SocketProvider', () => {
    const queryClient = createTestQueryClient()
    const { result } = renderHook(() => useSocket(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      ),
    })
    expect(result.current).toBeNull()
  })

  it('returns the socket inside SocketProvider', () => {
    const { result } = renderHook(() => useSocket(), { wrapper: createWrapper() })
    expect(result.current).toBe(mockSocket)
  })
})

describe('useTaskEvents', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockSocket.connected = true
    mockUseAuth.mockReturnValue(authState)
  })

  it('subscribes to task and connection events and removes listeners on unmount', () => {
    const { unmount } = renderHook(() => useTaskEvents(), { wrapper: createWrapper() })
    const registered = mockSocket.on.mock.calls.map(([event]: [string]) => event)
    const taskEvents = taskEventCases.map(({ eventName }) => eventName)
    expect(registered).toEqual(expect.arrayContaining([...taskEvents, 'connect', 'disconnect']))
    expect(registered.filter((event: string) => event === 'connect').length).toBeGreaterThanOrEqual(
      2
    )
    expect(
      registered.filter((event: string) => event === 'disconnect').length
    ).toBeGreaterThanOrEqual(2)

    unmount()
    const removed = mockSocket.off.mock.calls.map(([event]: [string]) => event)
    expect(removed).toEqual(expect.arrayContaining([...taskEvents, 'connect', 'disconnect']))
  })

  it.each([true, false])('reports connection state as %s', (connected) => {
    mockSocket.connected = connected
    const { result } = renderHook(() => useTaskEvents(), { wrapper: createWrapper() })
    expect(result.current.isConnected).toBe(connected)
  })

  it('reports disconnected with no socket', () => {
    mockUseAuth.mockReturnValue({ ...authState, isAuthenticated: false, user: null })
    const { result } = renderHook(() => useTaskEvents(), { wrapper: createWrapper() })
    expect(result.current).toEqual({ isConnected: false, lastEvent: null })
  })

  it.each(taskEventCases)(
    'passes complete $eventName payload to its callback and lastEvent',
    ({ eventName, event, callback, invalidatesTasks }) => {
      const callbacks = {
        onStatusChange: vi.fn(),
        onProgress: vi.fn(),
        onCompleted: vi.fn(),
        onFailed: vi.fn(),
      }
      const queryClient = createTestQueryClient()
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
      const { result } = renderHook(() => useTaskEvents({ ...callbacks, taskId: event.task_id }), {
        wrapper: createWrapper(queryClient),
      })

      act(() => getRegisteredHandler(eventName)(event))

      expect(callbacks[callback]).toHaveBeenCalledWith(event)
      expect(result.current.lastEvent).toEqual(event)
      if (invalidatesTasks) {
        expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['tasks'] })
      } else {
        expect(invalidateSpy).not.toHaveBeenCalled()
      }
    }
  )

  it.each(taskEventCases)(
    'ignores mismatched task ID for $eventName without callback, state, or query changes',
    ({ eventName, event, callback }) => {
      const callbacks = {
        onStatusChange: vi.fn(),
        onProgress: vi.fn(),
        onCompleted: vi.fn(),
        onFailed: vi.fn(),
      }
      const queryClient = createTestQueryClient()
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
      const { result } = renderHook(
        () => useTaskEvents({ ...callbacks, taskId: 'ffffffff-ffff-4fff-8fff-ffffffffffff' }),
        { wrapper: createWrapper(queryClient) }
      )

      act(() => getRegisteredHandler(eventName)(event))

      expect(callbacks[callback]).not.toHaveBeenCalled()
      expect(result.current.lastEvent).toBeNull()
      expect(invalidateSpy).not.toHaveBeenCalled()
    }
  )
})

function TestConsumer() {
  const socket = useSocket()
  return <div data-testid="socket-status">{socket ? 'connected' : 'disconnected'}</div>
}
