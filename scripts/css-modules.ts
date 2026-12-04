/**
 * Build plugin: compile `*.module.css` imports the way DSH 0.2.2-rc.5's
 * unpublished `clientBundle` preset does (packages/client/tsdown.client.ts,
 * `dsh-css-modules-inline`). lightningcss turns the stylesheet into a hashed
 * class map, and the generated module appends one
 * `<style data-plugin="<package>" data-plugin-css="<package>/<file>">` tag when
 * the client factory runs. DSH's module system identifies plugin-owned styles
 * by those attributes and removes them when the plugin is disabled.
 */
import { readFileSync } from 'node:fs'
import { basename, dirname, relative, resolve, sep } from 'node:path'
import { transform } from 'lightningcss'

/**
 * Virtual-id wrapper that keeps CSS Modules away from tsdown's own CSS
 * pipeline (which needs @tsdown/css). The id must not end in `.css`.
 */
const PREFIX = '\0dsh-skill-manager-css:'
const SUFFIX = '.mjs'

/** The slice of the Rolldown plugin context `load` uses. */
interface LoadContext {
  addWatchFile(id: string): void
}

/**
 * @param pluginId - the package name, stamped on every injected style tag.
 * @returns a Rolldown plugin that resolves and loads `*.module.css` imports.
 */
export function cssModules(pluginId: string): {
  readonly name: string
  resolveId(source: string, importer: string | undefined): string | null
  load(this: LoadContext, id: string): string | null
} {
  return {
    name: 'dsh-skill-manager-css-modules',
    resolveId(source, importer) {
      if (!source.endsWith('.module.css')) return null
      const file = importer === undefined ? source : resolve(dirname(importer), source)
      return PREFIX + file + SUFFIX
    },
    load(id) {
      if (!id.startsWith(PREFIX)) return null
      const file = id.slice(PREFIX.length, -SUFFIX.length)
      // The virtual id otherwise hides the stylesheet from the watch graph.
      this.addWatchFile(file)
      const { code, exports } = transform({
        // The class hash derives from the filename: a repository-relative one keeps lib/ identical on every machine.
        filename: relative(process.cwd(), file).split(sep).join('/'),
        // LF regardless of checkout, so lib/ is reproducible (see lf-sources.ts).
        code: Buffer.from(readFileSync(file, 'utf8').replace(/\r\n?/g, '\n')),
        cssModules: { pattern: '[hash]_[local]' },
        minify: true,
      })
      const classes: Record<string, string> = {}
      for (const [local, value] of Object.entries(exports ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
        classes[local] = value.name
      }
      const tagId = `${pluginId}/${basename(file)}`
      return [
        `const css = ${JSON.stringify(code.toString())};`,
        `const tagId = ${JSON.stringify(tagId)};`,
        'if (typeof document !== \'undefined\' && document.querySelector(\'style[data-plugin-css=\' + JSON.stringify(tagId) + \']\') === null) {',
        '  const tag = document.createElement(\'style\');',
        `  tag.dataset.plugin = ${JSON.stringify(pluginId)};`,
        '  tag.dataset.pluginCss = tagId;',
        '  tag.textContent = css;',
        '  document.head.appendChild(tag);',
        '}',
        `export default ${JSON.stringify(classes)};`,
      ].join('\n')
    },
  }
}
