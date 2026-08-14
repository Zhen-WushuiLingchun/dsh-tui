import { defineConfig } from 'tsdown'

/**
 * Self-contained publish build: transpile `src/` to `lib/` without project
 * references or type checking, so a git install (which runs only `prepare`)
 * produces runnable entry points with no monorepo context. The `@deepseek-ai/*`
 * imports are externalized: the dsh installation supplies them at runtime
 * through its profile module fallback.
 */
export default defineConfig({
  entry: ['src/index.ts', 'src/startup.ts'],
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  dts: false,
  clean: true,
})
