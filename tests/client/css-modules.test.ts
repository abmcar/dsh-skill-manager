// @vitest-environment jsdom
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cssModules } from '../../scripts/css-modules.ts'

const dirs: string[] = []
function stylesheet(name: string, contents: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'css-modules-'))
  dirs.push(dir)
  const file = join(dir, name)
  writeFileSync(file, contents)
  return file
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  document.head.querySelectorAll('style').forEach(tag => tag.remove())
})

/** Resolve and load one stylesheet import the way Rolldown drives the plugin. */
function load(file: string, importer = join(file, '..', 'Component.tsx')): string {
  const plugin = cssModules('dsh-skill-manager')
  const id = plugin.resolveId(`./${file.split('/').at(-1) as string}`, importer)
  expect(id).not.toBeNull()
  const watched: string[] = []
  const code = plugin.load.call({ addWatchFile: (path: string) => { watched.push(path) } }, id as string)
  expect(watched).toEqual([file])
  return code as string
}

/** Evaluate the generated ES module body and return its default export. */
function evaluate(code: string): Record<string, string> | undefined {
  const body = code.replace(/export default (.*);$/m, 'return $1;').replace(/^export \{\};$/m, 'return undefined;')
  return new Function(body)() as Record<string, string> | undefined
}

describe('cssModules build plugin', () => {
  it('compiles a CSS Module into a hashed class map and a plugin-owned style tag, like DSH\'s client preset', () => {
    const file = stylesheet('Card.module.css', '.card { color: var(--dsw-alias-label-primary); }\n.meta { font-size: 12px; }\n')
    const classes = evaluate(load(file))
    expect(Object.keys(classes ?? {})).toEqual(['card', 'meta'])
    expect(classes?.card).toMatch(/^[\w-]+_card$/)
    const tags = document.head.querySelectorAll('style[data-plugin="dsh-skill-manager"]')
    expect(tags).toHaveLength(1)
    const tag = tags[0] as HTMLStyleElement
    expect(tag.dataset.pluginCss).toBe('dsh-skill-manager/Card.module.css')
    expect(tag.textContent).toContain(`.${classes?.card as string}{color:var(--dsw-alias-label-primary)}`)
  })

  it('injects each stylesheet once, however often its module runs', () => {
    const code = load(stylesheet('Once.module.css', '.a { color: red; }'))
    evaluate(code)
    evaluate(code)
    expect(document.head.querySelectorAll('style[data-plugin-css="dsh-skill-manager/Once.module.css"]')).toHaveLength(1)
  })

  it('leaves every other import to the default resolver', () => {
    const plugin = cssModules('dsh-skill-manager')
    expect(plugin.resolveId('./plain.css', '/src/a.tsx')).toBeNull()
    expect(plugin.resolveId('react', '/src/a.tsx')).toBeNull()
    expect(plugin.load.call({ addWatchFile: () => {} }, '/src/a.tsx')).toBeNull()
  })
})
