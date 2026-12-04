/**
 * Build both halves of the plugin into lib/.
 *
 * - Host: `src/index.ts` → `lib/index.js` (ESM, Node). Shared DSH packages
 *   (peer dependencies) stay imports so the running DSH supplies them.
 * - Browser: `src/client/index.tsx` → `lib/client.js`, reproducing DSH
 *   0.2.2-rc.5's unpublished `clientBundle` preset
 *   (packages/client/tsdown.client.ts): one CJS factory wrapped in
 *   `window.__ModuleLoader__.load({ id, factory: (require) => { … } })`,
 *   with the shell's shared module table (packages/client/web/src/platform.ts)
 *   kept external and everything else inlined. `*.module.css` compiles into a
 *   class map plus a plugin-owned style tag, as in that preset (scripts/css-modules.ts).
 */
import { readFileSync } from 'node:fs'
import { defineConfig } from 'tsdown'
import { cssModules } from './scripts/css-modules.ts'
import { lfSources } from './scripts/lf-sources.ts'

const manifest = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  name: string
  peerDependencies?: Record<string, string>
  dependencies?: Record<string, string>
}

/** `PLATFORM_MODULES` of DSH 0.2.2-rc.5: the frozen module table every dynamic bundle resolves against. */
export const PLATFORM_MODULES: readonly string[] = [
  'react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@deepseek-ai/cordis',
  'zod', '@tanstack/react-virtual',
  '@deepseek-ai/dsh-client-store',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-dockkit',
]

const clientExternals = new Set(PLATFORM_MODULES)
const hostExternals = Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies })
const isHostExternal = (id: string): boolean =>
  id.startsWith('node:') || hostExternals.some(name => id === name || id.startsWith(`${name}/`))
const NODE_ENV = 'production'

export default defineConfig([
  {
    name: `${manifest.name}/host`,
    entry: { index: 'src/index.ts' },
    outDir: 'lib',
    format: 'esm',
    platform: 'node',
    target: 'node24',
    fixedExtension: false,
    dts: false,
    sourcemap: false,
    clean: false,
    deps: { neverBundle: isHostExternal, alwaysBundle: (id: string) => !isHostExternal(id) },
    plugins: [lfSources()],
  },
  {
    name: `${manifest.name}/client`,
    entry: { client: 'src/client/index.tsx' },
    outDir: 'lib',
    format: 'cjs',
    platform: 'browser',
    target: 'es2023',
    tsconfig: 'tsconfig.client.json',
    dts: false,
    sourcemap: true,
    // Same as DSH: readable identifiers, no statement folding.
    minify: { compress: false, mangle: false },
    clean: false,
    deps: {
      // A require() the module table cannot answer throws at runtime, so only
      // table specifiers stay external and everything else is inlined.
      neverBundle: (id: string) => clientExternals.has(id),
      alwaysBundle: (id: string) => !clientExternals.has(id),
    },
    inputOptions: { resolve: { conditionNames: ['production', 'browser', 'import', 'module', 'default'] } },
    define: {
      'process.env.NODE_ENV': JSON.stringify(NODE_ENV),
      'import.meta.env.MODE': JSON.stringify(NODE_ENV),
      'import.meta.env': JSON.stringify({ MODE: NODE_ENV }),
    },
    plugins: [lfSources(), cssModules(manifest.name), {
      // Mirror of DSH's bundle purity gate: a DSH value import outside the
      // module table would inline a second runtime instance.
      name: 'dsh-client-bundle-purity',
      resolveId(source: string) {
        if (source.startsWith('@deepseek-ai/') && !clientExternals.has(source)) {
          throw new Error(`client bundle purity: "${source}" is not in DSH's shared client module table`)
        }
        return null
      },
    }],
    outputOptions: {
      entryFileNames: 'client.js',
      chunkFileNames: 'client.[name].js',
      sourcemapExcludeSources: false,
      banner: chunk =>
        `window.__ModuleLoader__.load({ id: ${JSON.stringify(manifest.name)}, ${chunk.isEntry ? '' : `chunk: ${JSON.stringify(chunk.fileName)}, `}factory: (require) => {`,
      footer: 'return module.exports; } });',
      intro: 'var module = { exports: {} }; var exports = module.exports;',
    },
  },
])
