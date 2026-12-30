import { HttpResponse, http } from 'msw'
import { worker } from '../../../src/mocks/browser'
import { apiUrl } from '../../../src/mocks/handlers/utils'
import type { FailingRequest } from './failing-requests'

// Loaded into the page, so it shares the worker instance the application started.
let waiting: Promise<void> | undefined
let release: () => void = () => undefined
let isPassing = false

/** Refuse matching requests until a settle lets the existing handlers answer again. */
export function failRequests(rule: FailingRequest): void {
  const on = rule.method === 'GET' ? http.get : http.post
  worker.use(
    on(apiUrl(rule.path), async ({ request }) => {
      if (!new URL(request.url).search.includes(rule.query ?? '')) return undefined
      await waiting
      if (isPassing) return undefined
      return HttpResponse.json({ detail: rule.detail }, { status: rule.status })
    })
  )
}

export function holdRequest(): void {
  waiting = new Promise<void>((resolve) => {
    release = resolve
  })
}

export function settleRequest(outcome: 'fail' | 'pass'): void {
  isPassing = outcome === 'pass'
  waiting = undefined
  release()
}
