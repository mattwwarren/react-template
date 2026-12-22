import path from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

// These SDKs are installed only for the selected auth provider, so skip packages
// that may be absent during Vite's dev dependency scan and keep them external in builds.
const optionalAuthSdks = [
  '@ory/client-fetch',
  '@auth0/auth0-react',
  'keycloak-js',
  'aws-amplify',
  'aws-amplify/auth',
]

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
  const proxy = isDevServer
    ? {
        '/api': {
          target: getDevApiTarget(loadEnv(mode, __dirname, 'VITE_').VITE_API_URL),
          changeOrigin: true,
          rewrite: (reqPath: string) => reqPath.replace(/^\/api/, ''),
        },
      }
    : undefined

  return {
    plugins: [react()],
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
      rollupOptions: {
        external: optionalAuthSdks,
        output: {
          manualChunks: {
            vendor: ['react', 'react-dom', 'react-router-dom'],
            query: ['@tanstack/react-query'],
          },
        },
      },
    },
  }
})
