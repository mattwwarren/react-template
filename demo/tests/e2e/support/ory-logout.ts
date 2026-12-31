import { http } from 'msw'
import { worker } from '../../../src/mocks/browser'
import { apiUrl } from '../../../src/mocks/handlers/utils'

/** Holds one logout completion, then lets the existing handler return its failure. */
export function holdBrowserLogoutFailure() {
  let signalEntry: () => void = () => undefined
  let releaseResponse: () => void = () => undefined
  const entered = new Promise<void>((resolve) => {
    signalEntry = resolve
  })
  const held = new Promise<void>((resolve) => {
    releaseResponse = resolve
  })

  worker.use(
    http.get(
      apiUrl('/__ory/self-service/logout'),
      async () => {
        signalEntry()
        await held
        return undefined
      },
      { once: true }
    )
  )

  return {
    waitForEntry: () => entered,
    release: () => releaseResponse(),
  }
}
