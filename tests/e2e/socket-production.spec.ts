import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { expect, test } from './utils/fixtures'

// Acceptance criteria:
// - A signed-in production build with VITE_API_URL=/api and no socket override creates namespace /.
// - The browser opens its Socket.IO transport against the page origin at /ws/socket.io/.
// - Mock auth and MSW keep this browser flow independent of a real backend.
// demo-profile:start
test('production socket defaults to same-origin namespace /', async ({ page }, testInfo) => {
  const origin = new URL(page.url()).origin
  const assetBase = `/__socket-production-${randomUUID()}/`
  const appEntryPath = fileURLToPath(new URL('../../index.html', import.meta.url))
  const observerEntryPath = fileURLToPath(new URL('./support/socket-options.ts', import.meta.url))
  const environmentKeys = [
    'VITE_API_URL',
    'VITE_WS_URL',
    'VITE_USE_MOCKS',
    'VITE_AUTH_PROVIDER',
  ] as const
  const previousEnvironment = new Map(
    environmentKeys.map((key) => [key, process.env[key] ?? null] as const)
  )
  process.env.VITE_API_URL = '/api'
  process.env.VITE_WS_URL = ''
  process.env.VITE_USE_MOCKS = 'true'
  process.env.VITE_AUTH_PROVIDER = 'mock'

  let outputs: GeneratedOutput[]
  try {
    const result = await build({
      configFile: 'vite.config.ts',
      mode: 'production',
      base: assetBase,
      logLevel: 'silent',
      plugins: [
        {
          name: 'socket-production-e2e-observer',
          enforce: 'post',
          transformIndexHtml: {
            order: 'pre',
            handler(html) {
              const appEntry = '<script type="module" src="/src/main.tsx"></script>'
              if (!html.includes(appEntry)) {
                throw new Error('Production HTML did not contain the application entry')
              }
              const websocketProbe =
                '<script>(()=>{window.__socketWebSocketUrls=[];const NativeWebSocket=window.WebSocket;window.WebSocket=new Proxy(NativeWebSocket,{construct(target,args,newTarget){window.__socketWebSocketUrls.push(String(args[0]));return Reflect.construct(target,args,newTarget)}})})()</script>'
              return html.replace(
                appEntry,
                `${websocketProbe}\n    <!-- socket-production-observer -->\n    ${appEntry}`
              )
            },
          },
          generateBundle(_options, bundle) {
            const indexHtml = bundle['index.html']
            const app = Object.values(bundle).find(
              (entry) => entry.type === 'chunk' && entry.isEntry && entry.name === 'index'
            )
            const observer = Object.values(bundle).find(
              (entry) => entry.type === 'chunk' && entry.isEntry && entry.name === 'socketOptions'
            )
            if (
              indexHtml?.type !== 'asset' ||
              typeof indexHtml.source !== 'string' ||
              !app ||
              !observer
            ) {
              const emitted = Object.values(bundle)
                .map((entry) => `${entry.type}:${entry.name ?? entry.fileName}`)
                .join(', ')
              throw new Error(
                `Production build did not emit app and socket observer entries: ${emitted}`
              )
            }

            const marker = '<!-- socket-production-observer -->'
            const appScript = `<script type="module" crossorigin src="${assetBase}${app.fileName}"></script>`
            const observerScript = `<script type="module" crossorigin src="${assetBase}${observer.fileName}"></script>`
            if (!indexHtml.source.includes(marker) || !indexHtml.source.includes(appScript)) {
              throw new Error('Production HTML did not retain the observer marker and app entry')
            }
            indexHtml.source = indexHtml.source.replace(marker, observerScript)
          },
        },
      ],
      build: {
        write: false,
        publicDir: false,
        rolldownOptions: {
          input: { index: appEntryPath, socketOptions: observerEntryPath },
        },
      },
    })
    outputs = generatedOutputs(result)
  } finally {
    for (const [key, value] of previousEnvironment) {
      if (value === null) delete process.env[key]
      else process.env[key] = value
    }
  }

  const indexHtml = outputs.find((output) => output.fileName === 'index.html')
  if (!indexHtml || typeof indexHtml.body !== 'string') {
    throw new Error('Production build did not emit an HTML entry')
  }
  const failedRequests: string[] = []
  page.on('requestfailed', (request) => {
    failedRequests.push(
      `${new URL(request.url()).origin}${new URL(request.url()).pathname}: ${request.failure()?.errorText ?? 'unknown'}`
    )
  })
  page.on('console', (message) => {
    if (message.type() === 'error') failedRequests.push(`console: ${message.text()}`)
  })

  await page.evaluate(async () => {
    const registrations = await navigator.serviceWorker.getRegistrations()
    await Promise.all(registrations.map((registration) => registration.unregister()))
  })
  await page.goto('about:blank')
  await page.addInitScript(() => {
    const register = navigator.serviceWorker.register.bind(navigator.serviceWorker)
    navigator.serviceWorker.register = (scriptURL, options = {}) =>
      register(scriptURL, { ...options, scope: '/api/' })
  })

  await page.route(
    (url) => url.origin === origin && url.pathname === '/',
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: indexHtml.contentType,
        body: indexHtml.body,
      })
    }
  )
  await page.route(
    (url) => url.origin === origin && url.pathname.startsWith(assetBase),
    async (route) => {
      const fileName = new URL(route.request().url()).pathname.slice(assetBase.length)
      const output = outputs.find((entry) => entry.fileName === fileName)
      if (!output) {
        failedRequests.push(`missing production asset: ${fileName ?? '<unknown>'}`)
        await route.fulfill({ status: 404, body: 'Production asset not found' })
        return
      }
      await route.fulfill({
        status: 200,
        contentType: output.contentType,
        body: output.body,
      })
    }
  )

  await page.goto(origin)
  try {
    await expect(page.getByRole('banner')).toBeVisible()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`${message}\nFailed requests: ${failedRequests.join(', ') || '<none>'}`)
  }
  await page.screenshot({
    path: testInfo.outputPath('socket-production/signed-in.png'),
    fullPage: true,
  })

  const namespaces = await page.evaluate(() => window.__socketNamespaces ?? [])
  expect(
    namespaces.length,
    'The production observer must record Socket.IO namespaces'
  ).toBeGreaterThan(0)
  expect(namespaces, `Observed Socket.IO namespaces: ${JSON.stringify(namespaces)}`).toContain('/')
  const websocketUrls = await page.evaluate(() => window.__socketWebSocketUrls ?? [])
  expect(
    websocketUrls.length,
    `Observed browser WebSocket URLs: ${JSON.stringify(websocketUrls)}`
  ).toBeGreaterThan(0)

  const socketUrl = new URL(websocketUrls[0] ?? '')
  expect(socketUrl.host).toBe(new URL(origin).host)
  expect(['ws:', 'wss:']).toContain(socketUrl.protocol)
  expect(socketUrl.pathname).toBe('/ws/socket.io/')
})
// demo-profile:end

type GeneratedOutput = {
  fileName: string
  contentType: string
  body: string | Buffer
  type: string
  name?: string
  isEntry?: boolean
}

function generatedOutputs(result: unknown): GeneratedOutput[] {
  const bundles = Array.isArray(result) ? result : [result]
  const outputs: GeneratedOutput[] = []
  for (const bundle of bundles) {
    if (typeof bundle !== 'object' || bundle === null || !('output' in bundle)) {
      throw new Error('Vite production build returned an invalid output bundle')
    }
    const entries = (bundle as { output: unknown }).output
    if (!Array.isArray(entries))
      throw new Error('Vite production build did not return output files')
    for (const entry of entries) {
      if (typeof entry !== 'object' || entry === null || !('fileName' in entry)) continue
      const file = entry as {
        fileName: string
        type: string
        name?: string
        isEntry?: boolean
        source?: string | Uint8Array
        code?: string
      }
      const body = file.type === 'asset' ? file.source : file.code
      if (typeof body !== 'string' && !(body instanceof Uint8Array)) continue
      const extension = file.fileName.split('.').at(-1)?.toLowerCase()
      const contentType =
        extension === 'html'
          ? 'text/html'
          : extension === 'js'
            ? 'text/javascript'
            : extension === 'css'
              ? 'text/css'
              : extension === 'json'
                ? 'application/json'
                : extension === 'svg'
                  ? 'image/svg+xml'
                  : extension === 'woff2'
                    ? 'font/woff2'
                    : 'application/octet-stream'
      outputs.push({
        fileName: file.fileName,
        contentType,
        body: typeof body === 'string' ? body : Buffer.from(body),
        type: file.type,
        name: file.name,
        isEntry: file.isEntry,
      })
    }
  }
  if (!outputs.some((output) => output.fileName === 'index.html')) {
    throw new Error('Vite production build did not emit index.html')
  }
  return outputs
}
