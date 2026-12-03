/**
 * Snapshots: validating what the skills.sh download API returns, and writing
 * it safely to disk.
 *
 * Every file path is checked before anything is written. Absolute paths,
 * drive letters, backslashes, empty, `.` and `..` segments, NUL bytes,
 * duplicates (also by case, for case-insensitive disks) and file/folder
 * clashes are rejected. Files are written only into a fresh staging folder,
 * never through an existing symlink, and each written file's real path is
 * checked to stay inside that folder.
 */
import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { isRecord } from './protocol.ts'

/** One file of a Snapshot, with a relative POSIX path. */
export interface SnapshotFile {
  readonly path: string
  readonly contents: string
}

/** A validated Snapshot. */
export interface Snapshot {
  readonly files: readonly SnapshotFile[]
  /** skills.sh's opaque Snapshot hash. */
  readonly hash: string
}

/** Most files one Snapshot may hold. */
const MAX_FILES = 1000
/** Deepest folder nesting inside a skill. */
const MAX_DEPTH = 16
/** Longest relative path. */
const MAX_PATH_LENGTH = 1024
/** Longest Snapshot hash accepted. */
const MAX_HASH_LENGTH = 256

/** A Snapshot that cannot be installed safely. Nothing has been written when it is thrown. */
export class InvalidSnapshotError extends Error {
  override readonly name = 'InvalidSnapshotError'
}

/**
 * Check one Snapshot file path.
 * @param path - untrusted path from skills.sh.
 * @returns a reason when the path is unsafe, otherwise undefined.
 */
export function unsafePathReason(path: string): string | undefined {
  if (path === '') return 'is empty'
  if (path.length > MAX_PATH_LENGTH) return 'is too long'
  if (path.includes('\0')) return 'contains a NUL byte'
  if (path.includes('\\')) return 'contains a backslash'
  if (path.startsWith('/') || /^[A-Za-z]:/.test(path)) return 'is absolute'
  // On NTFS `name:stream` writes an alternate data stream that no folder listing shows.
  if (path.includes(':')) return 'contains a colon'
  const segments = path.split('/')
  if (segments.length > MAX_DEPTH) return 'is nested too deep'
  if (segments.includes('..')) return 'has a .. segment'
  if (segments.some(segment => segment === '' || segment === '.')) return 'has an empty or . segment'
  return undefined
}

/**
 * Validate a download API response body.
 * @param body - parsed JSON from `/api/download/<id>`.
 * @returns the Snapshot.
 * @throws {InvalidSnapshotError} when the body is malformed or any path is unsafe.
 */
export function parseSnapshot(body: unknown): Snapshot {
  if (!isRecord(body) || !Array.isArray(body.files)) throw new InvalidSnapshotError('skills.sh sent a download without a file list')
  const { hash } = body
  if (typeof hash !== 'string' || hash === '' || hash.length > MAX_HASH_LENGTH) {
    throw new InvalidSnapshotError('skills.sh sent a download without a Snapshot hash')
  }
  if (body.files.length === 0) throw new InvalidSnapshotError('skills.sh sent a download with no files')
  if (body.files.length > MAX_FILES) throw new InvalidSnapshotError(`skills.sh sent more than ${MAX_FILES} files`)
  const files: SnapshotFile[] = []
  const seen = new Set<string>()
  for (const raw of body.files as unknown[]) {
    if (!isRecord(raw) || typeof raw.path !== 'string' || typeof raw.contents !== 'string') {
      throw new InvalidSnapshotError('skills.sh sent a file entry without a path and text contents')
    }
    const reason = unsafePathReason(raw.path)
    if (reason !== undefined) throw new InvalidSnapshotError(`refused unsafe file path ${JSON.stringify(raw.path)}: it ${reason}`)
    const key = raw.path.toLowerCase()
    if (seen.has(key)) throw new InvalidSnapshotError(`skills.sh sent ${JSON.stringify(raw.path)} twice`)
    seen.add(key)
    files.push({ path: raw.path, contents: raw.contents })
  }
  // A path that is both a file and a folder ("a" and "a/b") cannot be written.
  for (const { path } of files) {
    const segments = path.toLowerCase().split('/')
    for (let depth = 1; depth < segments.length; depth++) {
      if (seen.has(segments.slice(0, depth).join('/'))) {
        throw new InvalidSnapshotError(`skills.sh sent ${JSON.stringify(path)} below a file of the same name`)
      }
    }
  }
  const skillMd = files.find(file => file.path === 'SKILL.md')
  if (skillMd === undefined) throw new InvalidSnapshotError('the Snapshot has no SKILL.md at its root')
  const reason = unloadableReason(skillMd.contents)
  if (reason !== undefined) throw new InvalidSnapshotError(`DSH could not load this skill: its SKILL.md ${reason}`)
  return { files, hash }
}

/** DSH's skill name rule (rc5 `@deepseek-ai/dsh-skill`). */
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/**
 * Check the SKILL.md front matter DSH needs to load a skill: a `---` block with a
 * kebab-case `name` and a `description`. A light line-based check (no YAML
 * parser), so a skill that would replace a working one is at least loadable.
 * @param text - SKILL.md contents.
 * @returns a reason when DSH would skip the file, otherwise undefined.
 */
export function unloadableReason(text: string): string | undefined {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  if (lines[0]?.trim() !== '---') return 'has no front matter'
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---')
  if (end < 0) return 'has no closing front matter line'
  const block = lines.slice(1, end)
  const field = (key: string): string | undefined => {
    const line = block.find(entry => entry.startsWith(`${key}:`))
    return line?.slice(key.length + 1).trim()
  }
  const name = field('name')?.replace(/^(['"])(.*)\1$/, '$2')
  if (name === undefined || name === '') return 'has no name'
  if (!SKILL_NAME.test(name)) return `has an invalid name ${JSON.stringify(name)}`
  const description = field('description')
  if (description === undefined || description === '' || description === '""' || description === "''") return 'has no description'
  return undefined
}

/** Whether `child` is `parent` itself or lies inside it. */
function isInside(parent: string, child: string): boolean {
  const path = relative(parent, child)
  return path === '' || (path !== '..' && !path.startsWith(`..${sep}`) && !path.startsWith(sep))
}

/**
 * Write a Snapshot into a folder that must not exist yet.
 * @param target - folder to create; its parent must exist.
 * @param snapshot - a validated Snapshot.
 * @throws when a file cannot be written, or a path resolves outside `target`.
 */
export async function writeSnapshot(target: string, snapshot: Snapshot): Promise<void> {
  // `mkdir` without `recursive` fails on anything already there, a symlink included.
  await mkdir(target)
  const base = await realpath(target)
  for (const file of snapshot.files) {
    const path = join(base, ...file.path.split('/'))
    await mkdir(dirname(path), { recursive: true })
    if (!isInside(base, await realpath(dirname(path)))) {
      throw new InvalidSnapshotError(`refused file path ${JSON.stringify(file.path)}: it resolves outside the skill folder`)
    }
    // `wx` never follows or replaces an existing entry.
    await writeFile(path, file.contents, { flag: 'wx' })
  }
}

/** Hashes of a skill folder's files, as the Manifest records them. */
export interface FolderHashes {
  /** sha256 of the sorted `<sha256>  <path>\n` lines (the format of a `shasum -a 256` listing). */
  readonly localHash: string
  /** sha256 of each file, by relative POSIX path. */
  readonly files: Readonly<Record<string, string>>
}

const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex')

/**
 * Hash every regular file under a skill folder. Symlinks are not followed.
 * @param folder - the skill folder.
 * @returns the Local content hash and per-file hashes.
 * @throws {InvalidSnapshotError} when the folder holds a symlink or another non-regular entry.
 */
export async function hashSkillFolder(folder: string): Promise<FolderHashes> {
  // A Map: a file named `__proto__` must count like any other.
  const files = new Map<string, string>()
  async function walk(dir: string, prefix: string): Promise<void> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      const full = join(dir, entry.name)
      if (entry.isDirectory()) await walk(full, path)
      else if (entry.isFile()) files.set(path, sha256(await readFile(full)))
      else throw new InvalidSnapshotError(`${path} is not a regular file`)
    }
  }
  if (!(await lstat(folder)).isDirectory()) throw new InvalidSnapshotError(`${folder} is not a folder`)
  await walk(folder, '')
  const sorted = [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  const listing = sorted.map(([path, digest]) => `${digest}  ${path}\n`).join('')
  return { localHash: sha256(listing), files: Object.fromEntries(sorted) }
}
