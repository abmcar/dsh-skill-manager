import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { lfSources } from '../scripts/lf-sources.ts'

const dirs: string[] = []
function sourceFile(name: string, contents: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'lf-sources-'))
  dirs.push(dir)
  const file = join(dir, name)
  writeFileSync(file, contents)
  return file
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('lfSources build plugin', () => {
  it('loads a CRLF TypeScript source with LF line endings, so the bundle and its sourcesContent match an LF checkout', () => {
    const file = sourceFile('a.tsx', 'const a = 1\r\nexport { a }\r\n')
    expect(lfSources().load(file)).toBe('const a = 1\nexport { a }\n')
  })

  it('leaves LF sources and non-source modules to the default loader', () => {
    expect(lfSources().load(sourceFile('b.ts', 'export const b = 1\n'))).toBeNull()
    expect(lfSources().load(sourceFile('c.css', 'a{}\r\n'))).toBeNull()
    expect(lfSources().load('\0virtual:thing')).toBeNull()
  })
})
