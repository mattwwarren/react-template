import type { Page } from '@playwright/test'

export interface FailingRequest {
  method: 'GET' | 'POST'
  /** The exact request path, e.g. /api/users. */
  path: string
  /** Narrows to requests carrying this query string fragment. */
  query?: string
  status: number
  detail: string
  /** Hold from the first matching request, not only after holdRequest. */
  held?: boolean
  /** Answer with this body in place of the failure detail. */
  body?: unknown
}

interface RequestControl {
  /** Keep the next matching request waiting until it is settled. */
  hold: () => void
  /** Settle the waiting request with the failure, or let it and later ones through. */
  settle: (outcome: 'fail' | 'pass') => void
}

type ControlledWindow = Window & { failingRequest: RequestControl }

// Runs in the page. The mock service worker answers behind fetch, where routing cannot reach.
// Why not worker.use: the first access check follows a reload, which drops runtime handlers.
function install(rule: FailingRequest): void {
  const original = window.fetch.bind(window)
  let isHolding = rule.held === true
  let isPassing = false
  let release: () => void = () => {}
  const control: RequestControl = {
    hold: () => {
      isHolding = true
    },
    settle: (outcome) => {
      isHolding = false
      isPassing = outcome === 'pass'
      release()
    },
  }
  Object.assign(window, { failingRequest: control })
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString(), location.href)
    const isMatch =
      (init?.method ?? 'GET') === rule.method &&
      url.pathname === rule.path &&
      url.search.includes(rule.query ?? '')
    if (!isMatch) return original(input, init)
    if (isHolding) {
      await new Promise<void>((resolve) => {
        release = resolve
      })
    }
    if (isPassing) return original(input, init)
    return new Response(JSON.stringify(rule.body ?? { detail: rule.detail }), {
      status: rule.status,
      headers: { 'Content-Type': 'application/json' },
    })
  }
}

/** Fail matching requests from now on, in the document already open. */
export async function failRequests(page: Page, rule: FailingRequest): Promise<void> {
  await page.evaluate(install, rule)
}

/** Fail matching requests from the first one the next document sends. */
export async function failRequestsAfterReload(page: Page, rule: FailingRequest): Promise<void> {
  await page.addInitScript(install, rule)
  await page.reload()
}

export async function holdRequest(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as ControlledWindow).failingRequest.hold())
}

export async function settleRequest(page: Page, outcome: 'fail' | 'pass'): Promise<void> {
  await page.evaluate(
    (value) => (window as unknown as ControlledWindow).failingRequest.settle(value),
    outcome
  )
}
