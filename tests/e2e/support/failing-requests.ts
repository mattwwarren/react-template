import type { Page } from '@playwright/test'

export interface FailingRequest {
  method: 'GET' | 'POST'
  /** The API path an MSW handler would use, e.g. /users. */
  path: string
  /** Narrows to requests carrying this query string fragment. */
  query?: string
  status: number
  detail: string
}

type Handlers = typeof import('./failing-handlers')

const HANDLERS = '/tests/e2e/support/failing-handlers.ts'

/** Fail matching requests from now on, in the document already open. */
export async function failRequests(page: Page, rule: FailingRequest): Promise<void> {
  await page.evaluate(
    async ([modulePath, value]) => {
      const loadModule = (path: string) => import(path)
      const handlers = (await loadModule(modulePath)) as Handlers
      handlers.failRequests(value)
    },
    [HANDLERS, rule] as const
  )
}

/** Fail matching requests from the first one the next document sends. */
export async function failRequestsAfterReload(page: Page, rule: FailingRequest): Promise<void> {
  // The init script's small import resolves before the application has started its worker.
  await page.addInitScript(
    ([modulePath, value]) => {
      const loadModule = (path: string) => import(path)
      void loadModule(modulePath).then((handlers: Handlers) => handlers.failRequests(value))
    },
    [HANDLERS, rule] as const
  )
  await page.reload()
}

export async function holdRequest(page: Page): Promise<void> {
  await page.evaluate(async (modulePath) => {
    const loadModule = (path: string) => import(path)
    const handlers = (await loadModule(modulePath)) as Handlers
    handlers.holdRequest()
  }, HANDLERS)
}

export async function settleRequest(page: Page, outcome: 'fail' | 'pass'): Promise<void> {
  await page.evaluate(
    async ([modulePath, value]) => {
      const loadModule = (path: string) => import(path)
      const handlers = (await loadModule(modulePath)) as Handlers
      handlers.settleRequest(value)
    },
    [HANDLERS, outcome] as const
  )
}
