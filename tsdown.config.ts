import { defineConfig } from 'tsdown'
import { transformAsync } from '@babel/core'
import solid from 'babel-preset-solid'
import tsPreset from '@babel/preset-typescript'
import moduleResolver from 'babel-plugin-module-resolver'

/**
 * Self-contained publish build: transpile `src/` to `lib/` without project
 * references or type checking, so a git install (which runs only `prepare`)
 * produces runnable entry points with no monorepo context. The `@deepseek-ai/*`
 * imports are externalized: the dsh installation supplies them at runtime
 * through its profile module fallback.
 *
 * JSX must go through babel-preset-solid, not rolldown's built-in transform:
 * Solid's reactivity relies on each JSX prop compiling to a getter, and on
 * `solid-js` resolving to the client build (`dist/solid.js`) rather than the
 * SSR entry. This mirrors opencode's `transformSolidSource` (babel-preset-solid
 * with `generate: "universal"` + `moduleName: "@opentui/solid"`, plus the
 * `solid-js` → `dist/solid.js` module-resolver remap).
 */
function solidTransformPlugin() {
  return {
    name: 'dsh-tui-solid',
    async transform(code, id) {
      if (!/\.[cm]?tsx?$/.test(id)) return null
      const isTsx = /\.[cm]?tsx$/.test(id)
      const presets = [
        ...(isTsx ? [[solid, { moduleName: '@opentui/solid', generate: 'universal' }]] : []),
        [tsPreset],
      ]
      const result = await transformAsync(code, {
        filename: id,
        configFile: false,
        babelrc: false,
        presets,
        plugins: [
          [moduleResolver, {
            resolvePath(specifier) {
              if (specifier === 'solid-js') return 'solid-js/dist/solid.js'
              if (specifier === 'solid-js/store') return 'solid-js/store/dist/store.js'
              return specifier
            },
          }],
        ],
      })
      return { code: result?.code ?? code, map: result?.map }
    },
  }
}

export default defineConfig({
  entry: [
    'src/index.ts',
    'src/startup.ts',
    'src/ui.tsx',
    'src/stream.ts',
    'src/hole.ts',
    'src/telemetry.ts',
    'src/commands.ts',
    'src/attachments.ts',
    'src/lifecycle.ts',
  ],
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  dts: false,
  clean: true,
  plugins: [solidTransformPlugin()],
})
