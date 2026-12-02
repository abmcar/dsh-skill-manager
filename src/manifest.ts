/**
 * The Manifest: the plugin's record of every Managed skill, kept as one
 * dotfile in the DSH skill directory (DSH's skill discovery only loads
 * folders with a SKILL.md and `*.md` files, so it ignores it). Writes are
 * atomic: a temp file in the same directory, then a rename over the old one.
 */
import { randomBytes } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isManagedSkill, type ManagedSkill } from './protocol.ts'

/** File name of the Manifest inside the DSH skill directory. */
export const MANIFEST_FILE = '.skill-manager.json'

/** Manifest file format version. */
const VERSION = 1

/** The Manifest's file content. */
export interface Manifest {
  readonly version: typeof VERSION
  readonly skills: readonly ManagedSkill[]
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The Manifest could not be read; the plugin refuses to guess and overwrite it. */
export class ManifestError extends Error {
  override readonly name = 'ManifestError'
}

/**
 * Read the Manifest.
 * @param skillDir - the DSH skill directory.
 * @returns the Manifest; an empty one when the file does not exist yet.
 * @throws {ManifestError} when the file is unreadable or malformed.
 */
export async function readManifest(skillDir: string): Promise<Manifest> {
  let text: string
  try {
    text = await readFile(join(skillDir, MANIFEST_FILE), 'utf8')
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: VERSION, skills: [] }
    throw new ManifestError(`cannot read the Skill Manager manifest: ${(error as Error).message}`)
  }
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    throw new ManifestError(`the Skill Manager manifest ${MANIFEST_FILE} is not valid JSON; fix or remove it`)
  }
  if (!isObject(body) || body.version !== VERSION || !Array.isArray(body.skills) || !body.skills.every(isManagedSkill)) {
    throw new ManifestError(`the Skill Manager manifest ${MANIFEST_FILE} has an unknown format; fix or remove it`)
  }
  return { version: VERSION, skills: body.skills }
}

/**
 * Replace the Manifest atomically. A symlink at the Manifest path is replaced, never written through.
 * @param skillDir - the DSH skill directory.
 * @param skills - every Managed skill.
 */
export async function writeManifest(skillDir: string, skills: readonly ManagedSkill[]): Promise<void> {
  const manifest: Manifest = { version: VERSION, skills: [...skills].sort((a, b) => a.id.localeCompare(b.id)) }
  const temp = join(skillDir, `${MANIFEST_FILE}.${randomBytes(6).toString('hex')}.tmp`)
  try {
    await writeFile(temp, `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' })
    await rename(temp, join(skillDir, MANIFEST_FILE))
  } catch (error: unknown) {
    await rm(temp, { force: true })
    throw error
  }
}
