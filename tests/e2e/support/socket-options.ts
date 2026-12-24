import { Manager } from 'socket.io-client'

declare global {
  interface Window {
    __socketOrganizationIds: Array<string | null>
  }
}

window.__socketOrganizationIds = []

const originalSocket = Manager.prototype.socket

Manager.prototype.socket = function (namespace, options) {
  if (namespace === '/') {
    const auth = options?.auth
    const orgId =
      typeof auth === 'object' && auth !== null
        ? Object.getOwnPropertyDescriptor(auth, 'org_id')?.value
        : undefined

    window.__socketOrganizationIds.push(typeof orgId === 'string' ? orgId : null)
  }

  return originalSocket.call(this, namespace, options)
}
