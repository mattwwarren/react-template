import { createValueStore } from '@/lib/valueStore'

/**
 * What happened to a self-disable confirmation. It lives outside React because an actor change
 * remounts the account menu on the picker and welcome screens, and the message must survive it.
 */
const store = createValueStore('')

export const readConsentNotice = store.read
export const writeConsentNotice = store.write
export const subscribeConsentNotice = store.subscribe
