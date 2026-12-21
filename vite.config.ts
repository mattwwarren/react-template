import path from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// These SDKs are installed only for the selected auth provider, so skip packages
// that may be absent during Vite's dev dependency scan and keep them external in builds.
const optionalAuthSdks = [
  '@ory/client-fetch',
  '@auth0/auth0-react',
  'keycloak-js',
  'aws-amplify',
  'aws-amplify/auth',
]

// https://vite.dev/config/
export default defineConfig({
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
    proxy: {
      '/api': {
        target: process.env.VITE_API_URL ?? 'http://localhost:8000',
        changeOrigin: true,
        rewrite: (reqPath) => reqPath.replace(/^\/api/, ''),
      },
    },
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
})
