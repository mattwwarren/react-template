import path from 'node:path'
import babel from '@rolldown/plugin-babel'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

const noExperimentalWebStorage = '--no-experimental-webstorage'
const optionalAuthSdkIds = new Set([
  '@auth0/auth0-react',
  'keycloak-js',
  'aws-amplify',
  'aws-amplify/auth',
  'aws-amplify/utils',
  await (async () => {
    const manifestValue: unknown = JSON.parse(
      (await import('node:fs')).readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')
    )
    const isRecord = (value: unknown): value is Record<string, unknown> =>
      typeof value === 'object' && value !== null && !Array.isArray(value)
    if (
      !isRecord(manifestValue) ||
      !isRecord(manifestValue.dependencies) ||
      !isRecord(manifestValue.devDependencies)
    ) {
      throw new Error('package.json must declare dependency objects for SDK resolution.')
    }
    return Object.hasOwn(manifestValue.dependencies, '@ory/client-fetch') ||
      Object.hasOwn(manifestValue.devDependencies, '@ory/client-fetch')
      ? ''
      : '@ory/client-fetch'
  })(),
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
    react(),
    ...(mode === 'react-compiler' ? [babel({ presets: [reactCompilerPreset()] })] : []),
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
