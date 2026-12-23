import path from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

const noExperimentalWebStorage = '--no-experimental-webstorage'
const optionalAuthSdkIds = new Set([
  '@ory/client-fetch',
  '@auth0/auth0-react',
  'keycloak-js',
  'aws-amplify',
  'aws-amplify/auth',
])
const optionalAuthSdkPrefix = '\0optional-auth-sdk:'

const optionalAuthSdkResolver = {
  name: 'vitest-optional-auth-sdk-resolver',
  enforce: 'post' as const,
  resolveId(source: string): string | null {
    return optionalAuthSdkIds.has(source) ? `${optionalAuthSdkPrefix}${source}` : null
  },
  load(id: string): string | null {
    if (!id.startsWith(optionalAuthSdkPrefix)) return null
    const specifier = id.slice(optionalAuthSdkPrefix.length)
    return `throw new Error(${JSON.stringify(`Cannot find module '${specifier}' (optional auth SDK is not installed)`)})`
  },
}

export default defineConfig(({ mode }) => ({
  plugins: [
    react(
      mode === 'react-compiler'
        ? {
            babel: {
              plugins: [['babel-plugin-react-compiler', {}]],
            },
          }
        : {}
    ),
    optionalAuthSdkResolver,
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  test: {
    // Let jsdom provide storage instead of Node's Web Storage globals.
    execArgv: process.allowedNodeEnvironmentFlags.has(noExperimentalWebStorage)
      ? [noExperimentalWebStorage]
      : [],
    globals: true,
    environment: './src/test/env/jsdom-native-fetch.ts',
    setupFiles: ['./src/test/setup.ts'],
    include: [
      'src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
      'docs/examples/session-logout.test.tsx',
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      thresholds: {
        lines: 80,
        functions: 80,
        branches: 80,
        statements: 80,
      },
      exclude: [
        'node_modules/',
        'src/components/ui/**', // shadcn components
        'src/mocks/**',
        '**/*.test.{ts,tsx}',
        '**/__tests__/**',
        'src/test/**',
        '**/*.d.ts',
      ],
    },
  },
}))
