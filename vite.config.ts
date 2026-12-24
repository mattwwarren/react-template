import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import path from 'node:path'
import babel from '@rolldown/plugin-babel'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

const REUSABLE_ID = 'e2e-reusable-mock'

function e2eIdentityPlugin(id: string, mock: boolean) {
  let rootSha256 = ''
  return {
    name: 'playwright-server-identity',
    configResolved(config: { root: string }) {
      rootSha256 = createHash('sha256').update(realpathSync(config.root)).digest('hex')
    },
    configureServer(server: import('vite').ViteDevServer) {
      server.middlewares.use((request, response, next) => {
        if (request.method !== 'GET' || request.url !== '/__e2e/identity') {
          next()
          return
        }
        response.statusCode = 200
        response.setHeader('content-type', 'application/json; charset=utf-8')
        response.setHeader('cache-control', 'no-store, no-cache, must-revalidate')
        response.setHeader('pragma', 'no-cache')
        response.end(JSON.stringify({ id, mock, rootSha256 }))
      })

      server.httpServer?.once('listening', () => {
        const address = server.httpServer?.address()
        if (!address || typeof address === 'string') {
          throw new Error('Playwright Vite server did not bind a TCP port')
        }
        console.log(`E2E_SERVER_READY port=${address.port}`)
      })
    },
  }
}

// Optional auth SDKs may be absent. Resolve installed packages and fail only when a
// missing SDK is used.
const optionalAuthSdks = [
  '@auth0/auth0-react',
  'keycloak-js',
  'aws-amplify',
  'aws-amplify/auth',
  'aws-amplify/utils',
]

const optionalAuthSdkPrefix = '\0react-template-optional-auth:'
const optionalAuthSdkFallback: import('vite').Plugin = {
  name: 'react-template-optional-auth-sdk-fallback',
  enforce: 'pre',
  async resolveId(source, importer) {
    if (!optionalAuthSdks.includes(source)) return null
    const resolved = await this.resolve(source, importer, { skipSelf: true })
    return resolved ?? `${optionalAuthSdkPrefix}${source}`
  },
  load(id) {
    if (!id.startsWith(optionalAuthSdkPrefix)) return null
    const specifier = id.slice(optionalAuthSdkPrefix.length)
    // The providers match "Cannot find module" to show their install instructions.
    return `throw new Error(${JSON.stringify(`Cannot find module '${specifier}' (optional auth SDK is not installed)`)})`
  },
}

function getDevApiTarget(apiUrl: string | undefined): string {
  const errorMessage =
    'VITE_API_URL must be set to an absolute HTTP(S) URL for the development API proxy'

  if (!apiUrl) throw new Error(errorMessage)

  try {
    const target = new URL(apiUrl)
    if (target.protocol === 'http:' || target.protocol === 'https:') return apiUrl
  } catch {
    throw new Error(errorMessage)
  }

  throw new Error(errorMessage)
}

// https://vite.dev/config/
export default defineConfig(({ command, mode, isPreview }) => {
  const isDevServer = command === 'serve' && !isPreview
  const viteEnv = loadEnv(mode, __dirname, 'VITE_')
  const isMock = viteEnv.VITE_USE_MOCKS === 'true'
  const serverId =
    process.env.E2E_SERVER_ID ??
    (process.env.E2E_REUSE_SERVER === '1' && isMock ? REUSABLE_ID : undefined)
  const proxy = isDevServer
    ? {
        '/api': {
          target: getDevApiTarget(viteEnv.VITE_API_URL),
          changeOrigin: true,
          rewrite: (reqPath: string) => reqPath.replace(/^\/api/, ''),
        },
      }
    : undefined

  return {
    plugins: [
      optionalAuthSdkFallback,
      react(),
      babel({ presets: [reactCompilerPreset()] }),
      ...(isDevServer && serverId ? [e2eIdentityPlugin(serverId, isMock)] : []),
    ],
    ...(process.env.E2E_VITE_CACHE_DIR ? { cacheDir: process.env.E2E_VITE_CACHE_DIR } : {}),
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    optimizeDeps: {
      exclude: optionalAuthSdks,
    },
    server: {
      port: 5173,
      host: true, // Allow external access for Docker
      ...(proxy ? { proxy } : {}),
    },
    build: {
      sourcemap: false,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'vendor',
                test: /(?:^|[\\/])node_modules[\\/](?:react|react-dom|react-router-dom|react-router)(?:[\\/]|$)/,
              },
              {
                name: 'query',
                test: /(?:^|[\\/])node_modules[\\/]@tanstack[\\/](?:react-query|query-core)(?:[\\/]|$)/,
              },
            ],
          },
        },
      },
    },
  }
})
