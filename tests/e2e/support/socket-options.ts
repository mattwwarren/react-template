import { Manager } from 'socket.io-client'

declare global {
  interface Window {
    __socketNamespaces: Array<string>
    __socketOrganizationIds: Array<string | null>
    __socketWebSocketUrls: Array<string>
  }
}

window.__socketNamespaces = []
window.__socketOrganizationIds = []
window.__socketWebSocketUrls = []

const originalSocket = Manager.prototype.socket

Manager.prototype.socket = function (namespace, options) {
  window.__socketNamespaces.push(namespace)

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
