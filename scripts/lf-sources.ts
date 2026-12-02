/**
 * Build plugin: load TypeScript sources with LF line endings. The committed
 * client source map embeds sources (`sourcesContent`), so a CRLF checkout
 * (`core.autocrlf=true`) would otherwise produce a different lib/ and fail
 * `check:build`. `.gitattributes` pins LF too; this keeps the build
 * reproducible even when that is overridden.
 */
import { readFileSync } from 'node:fs'

const SOURCE = /\.(?:[cm]?ts|tsx)$/

/** @returns a Rolldown plugin whose `load` hook normalizes CRLF in TypeScript sources. */
export function lfSources(): { readonly name: string; load(id: string): string | null } {
  return {
    name: 'dsh-skill-manager-lf-sources',
    load(id: string): string | null {
      if (id.startsWith('\0') || !SOURCE.test(id)) return null
      const code = readFileSync(id, 'utf8')
      return code.includes('\r') ? code.replace(/\r\n?/g, '\n') : null
    },
  }
}
