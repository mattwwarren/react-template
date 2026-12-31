import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import type { Socket } from 'socket.io-client'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ useAuth: vi.fn() }))

vi.mock('@/auth', () => ({ useAuth: mocks.useAuth }))
vi.mock('socket.io-client', () => ({ io: vi.fn() }))

import { io } from 'socket.io-client'
import { clearSelectedOrganization, setSelectedOrganization } from '@/lib/organization'
import { SocketProvider } from '../SocketContext'
import { useSocket } from '../useSocket'

const ORG_A = '11111111-1111-4111-8111-111111111111'
const ORG_B = '22222222-2222-4222-8222-222222222222'
const ORG_NON_V4 = '33333333-3333-1333-8333-333333333333'

interface SocketDouble {
  on: ReturnType<typeof vi.fn>
  disconnect: ReturnType<typeof vi.fn>
}

const sockets: SocketDouble[] = []

function getSocket(index: number): SocketDouble {
  const socket = sockets[index]
  if (!socket) throw new Error(`Socket ${index} was not created`)
  return socket
}

function expectNoAuth(index: number): void {
  const call = vi.mocked(io).mock.calls[index]
  if (!call) throw new Error(`Socket call ${index} was not made`)
  expect(call[1]).not.toHaveProperty('auth')
}

function SocketWrapper({ children }: { children: ReactNode }) {
  return <SocketProvider>{children}</SocketProvider>
}

function dispatchStorage(
  key: string | null,
  oldValue: string | null,
  newValue: string | null
): void {
  window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue }))
}

describe('SocketProvider organization handshake', () => {
  beforeEach(() => {
    localStorage.clear()
    sockets.length = 0
    vi.clearAllMocks()
    vi.mocked(io).mockImplementation(() => {
      const socket: SocketDouble = { on: vi.fn(), disconnect: vi.fn() }
      sockets.push(socket)
      return socket as unknown as Socket
    })
    mocks.useAuth.mockReturnValue({ isAuthenticated: true })
  })

  it('sends the selected organization and replaces its socket when selection changes', () => {
    localStorage.setItem('selectedOrganizationId', ORG_A)
    const { result } = renderHook(() => useSocket(), { wrapper: SocketWrapper })

    expect(io).toHaveBeenCalledTimes(1)
    expect(io).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        auth: { org_id: ORG_A },
        path: '/ws/socket.io/',
        withCredentials: true,
        transports: ['websocket', 'polling'],
      })
    )
    const firstSocket = getSocket(0)
    expect(result.current).toBe(firstSocket)

    act(() => setSelectedOrganization(ORG_B))

    expect(io).toHaveBeenCalledTimes(2)
    expect(io).toHaveBeenNthCalledWith(
      2,
      expect.any(String),
      expect.objectContaining({ auth: { org_id: ORG_B } })
    )
    const secondSocket = getSocket(1)
    expect(firstSocket.disconnect).toHaveBeenCalledTimes(1)
    const disconnectOrder = firstSocket.disconnect.mock.invocationCallOrder[0]
    const replacementOrder = vi.mocked(io).mock.invocationCallOrder[1]
    if (disconnectOrder === undefined || replacementOrder === undefined) {
      throw new Error('Expected disconnect and replacement calls to be recorded')
    }
    expect(disconnectOrder).toBeLessThan(replacementOrder)
    expect(result.current).toBe(secondSocket)
  })

  it('responds to native storage changes after storage is updated and ignores same or unrelated IDs', () => {
    localStorage.setItem('selectedOrganizationId', ORG_A)
    renderHook(() => useSocket(), { wrapper: SocketWrapper })

    act(() => {
      localStorage.setItem('selectedOrganizationId', ORG_A)
      dispatchStorage('selectedOrganizationId', ORG_A, ORG_A)
      dispatchStorage('another-key', null, ORG_B)
    })
    expect(io).toHaveBeenCalledTimes(1)

    act(() => {
      localStorage.setItem('selectedOrganizationId', ORG_B)
      dispatchStorage('selectedOrganizationId', ORG_A, ORG_B)
    })

    expect(io).toHaveBeenCalledTimes(2)
    expect(io).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.objectContaining({ auth: { org_id: ORG_B } })
    )

    act(() => {
      localStorage.clear()
      dispatchStorage(null, ORG_B, null)
    })
    expect(io).toHaveBeenCalledTimes(3)
    expectNoAuth(2)
  })

  it.each([
    ['missing', null],
    ['malformed', 'not-an-org-id'],
    ['non-v4', ORG_NON_V4],
  ])('omits handshake auth when the selection is %s', (_label, orgId) => {
    if (orgId) localStorage.setItem('selectedOrganizationId', orgId)

    renderHook(() => useSocket(), { wrapper: SocketWrapper })

    expect(io).toHaveBeenCalledTimes(1)
    expectNoAuth(0)
  })

  it('reconnects without an organization when the selection is cleared', () => {
    localStorage.setItem('selectedOrganizationId', ORG_A)
    renderHook(() => useSocket(), { wrapper: SocketWrapper })

    act(() => clearSelectedOrganization())

    expect(io).toHaveBeenCalledTimes(2)
    expectNoAuth(1)
    expect(getSocket(0).disconnect).toHaveBeenCalledTimes(1)
  })

  it('disconnects on logout and opens no socket for signed-out organization changes', () => {
    localStorage.setItem('selectedOrganizationId', ORG_A)
    const { result, rerender } = renderHook(() => useSocket(), { wrapper: SocketWrapper })

    mocks.useAuth.mockReturnValue({ isAuthenticated: false })
    rerender()

    expect(getSocket(0).disconnect).toHaveBeenCalledTimes(1)
    expect(result.current).toBeNull()
    expect(io).toHaveBeenCalledTimes(1)

    act(() => setSelectedOrganization(ORG_B))
    expect(io).toHaveBeenCalledTimes(1)
    expect(result.current).toBeNull()
  })

  it('disconnects on unmount and ignores later organization changes', () => {
    localStorage.setItem('selectedOrganizationId', ORG_A)
    const { unmount } = renderHook(() => useSocket(), { wrapper: SocketWrapper })
    const firstSocket = getSocket(0)

    unmount()
    expect(firstSocket.disconnect).toHaveBeenCalledTimes(1)

    act(() => setSelectedOrganization(ORG_B))
    expect(io).toHaveBeenCalledTimes(1)
  })
})
