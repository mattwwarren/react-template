import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { expect, test as signedInTest } from './utils/fixtures'

// Acceptance criteria:
// - A signed-in production build with VITE_API_URL=/api and no socket override creates namespace /.
// - The browser opens its Socket.IO transport against the page origin at /ws/socket.io/.
// - Mock auth and MSW keep this browser flow independent of a real backend.
// demo-profile:start
const test = signedInTest.extend({
  // The automatic sign-in follows baseURL, so the session belongs to the production origin.
  baseURL: async ({ browserName: _browserName }, use) => {
    const server = await serveProductionBuild(await buildProduction())
    await use(server.origin)
    await server.close()
  },
})

test('production socket defaults to same-origin namespace /', async ({ page }, testInfo) => {
  const origin = new URL(page.url()).origin
  // The switcher renders only once organizations load, and only MSW can answer that here.
  await expect(
    page.getByRole('banner').getByRole('button', { name: /select organization/i })
  ).toBeVisible()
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

async function buildProduction(): Promise<GeneratedOutput[]> {
  const appEntryPath = fileURLToPath(new URL('../../index.html', import.meta.url))
  const observerEntryPath = fileURLToPath(new URL('./support/socket-options.ts', import.meta.url))
  const environmentKeys = [
    // Vite derives import.meta.env.DEV from NODE_ENV, not from the build mode.
    'NODE_ENV',
    'VITE_API_URL',
    'VITE_WS_URL',
    'VITE_USE_MOCKS',
    'VITE_AUTH_PROVIDER',
  ] as const
  const previousEnvironment = new Map(
    environmentKeys.map((key) => [key, process.env[key] ?? null] as const)
  )
  process.env.NODE_ENV = 'production'
  process.env.VITE_API_URL = '/api'
  process.env.VITE_WS_URL = ''
  process.env.VITE_USE_MOCKS = 'true'
  process.env.VITE_AUTH_PROVIDER = 'mock'

  try {
    const result = await build({
      configFile: 'vite.config.ts',
      mode: 'production',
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
            const appScript = `<script type="module" crossorigin src="/${app.fileName}"></script>`
            const observerScript = `<script type="module" crossorigin src="/${observer.fileName}"></script>`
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
    return generatedOutputs(result)
  } finally {
    for (const [key, value] of previousEnvironment) {
      if (value === null) delete process.env[key]
      else process.env[key] = value
    }
  }
}

// A real server, because requests made by a controlling service worker bypass page.route.
async function serveProductionBuild(outputs: GeneratedOutput[]) {
  const files = new Map<string, Pick<GeneratedOutput, 'contentType' | 'body'>>(
    outputs.map((output) => [`/${output.fileName}`, output])
  )
  files.set('/mockServiceWorker.js', {
    contentType: 'text/javascript',
    body: await readFile(new URL('../../public/mockServiceWorker.js', import.meta.url)),
  })

  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://127.0.0.1')
    // There is no backend: only application routes fall back to the SPA entry.
    const isRoute = extname(pathname) === '' && !/^\/(api|ws)\//.test(pathname)
    const file = files.get(pathname) ?? (isRoute ? files.get('/index.html') : undefined)
    if (!file) {
      response.writeHead(404).end()
      return
    }
    response.writeHead(200, { 'content-type': file.contentType }).end(file.body)
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const { port } = server.address() as AddressInfo

  return {
    origin: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve) => {
        server.close(resolve)
        server.closeAllConnections()
      }),
  }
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
