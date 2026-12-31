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
])
const manifest = JSON.parse(
  (await import('node:fs')).readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')
) as { dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown> }
if (!manifest.dependencies || !manifest.devDependencies) {
  throw new Error('package.json must declare dependency objects for SDK resolution.')
}
// Projects without the Ory SDK resolve it like the other optional SDKs and skip the suites
// that execute its converters or client. An SDK that is declared but missing still fails.
const realOrySdkSuites: string[] = []
if (
  !Object.hasOwn(manifest.dependencies, '@ory/client-fetch') &&
  !Object.hasOwn(manifest.devDependencies, '@ory/client-fetch')
) {
  optionalAuthSdkIds.add('@ory/client-fetch')
  realOrySdkSuites.push(
    'src/auth/__tests__/ory{Activation,ActivationRedaction,Form,Sdk}.test.ts',
    'src/auth/providers/__tests__/ory-actor-uncached.test.ts',
    'src/features/auth/__tests__/Ory*.test.tsx'
  )
}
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
    exclude: realOrySdkSuites,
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
