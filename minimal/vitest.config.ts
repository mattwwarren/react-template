import path from 'node:path'
import babel from '@rolldown/plugin-babel'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

const noExperimentalWebStorage = '--no-experimental-webstorage'
export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    ...(mode === 'react-compiler' ? [babel({ presets: [reactCompilerPreset()] })] : []),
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
    include: ['src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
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
