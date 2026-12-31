import { createValueStore } from '@/lib/valueStore'

/**
 * Self-disable confirmations that a page reload would lose: open, in flight or showing a refusal.
 * It lives outside React because a sent request outlives the menu that sent it. Never persisted.
 */
const store = createValueStore(0)

/** Count one confirmation until the returned release is called. */
export function holdForConsent(): () => void {
  store.write(store.read() + 1)
  let isHeld = true
  return () => {
    if (!isHeld) return
    isHeld = false
    store.write(store.read() - 1)
  }
}

export const readIsConsentHeld = (): boolean => store.read() > 0
export const subscribeConsentHold = store.subscribe
