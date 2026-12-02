/**
 * The Skill Manager module: owns the DSH skill directory and talks to
 * skills.sh. Later tickets grow this interface (install, list, update,
 * uninstall); the Host route
 * stays a thin dispatch onto it (ADR-0002).
 */
import { lstat, mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { readManifest, writeManifest } from './manifest.ts'
import type { InstallResult, ManagedList, ManagedSkill, OverwriteIntent, SearchResponse, SkillDescription, SkillManagerInfo } from './protocol.ts'
import { isInstallableSkillId } from './skill-id.ts'
import { hashSkillFolder, parseSnapshot, writeSnapshot } from './snapshot.ts'
import { describeSkill, searchSkills } from './skills-sh/api.ts'
import { createSkillsShClient, type SkillsShClient } from './skills-sh/client.ts'

/** Construction options for {@link SkillManager}. */
export interface SkillManagerOptions {
  /** Absolute DSH skill directory; the only place the module may write. */
  readonly skillDir: string
  /** The network client for every skills.sh call; defaults to the official hosts. */
  readonly skillsSh?: SkillsShClient
  /** Clock for Manifest timestamps. */
  readonly now?: () => Date
}

/** Prefix of the plugin's staging folders inside the DSH skill directory. */
export const STAGING_PREFIX = '.skill-manager-tmp-'

/** A Skill Manager refusal with a code the page renders. */
export class SkillManagerError extends Error {
  override readonly name = 'SkillManagerError'

  constructor(readonly code: 'reserved-folder', message: string) {
    super(message)
  }
}

/** Whether a path exists, without following a symlink at it. */
async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

const sameFolder = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/**
 * Resolve the DSH skill directory: `resolveDshHome()` plus `/skills`, which
 * DSH's default skill provider configuration scans. Per-profile
 * `skill-filesystem.dshHome` overrides are not followed (ADR-0003).
 * @param env - environment to read `DSH_HOME` from.
 * @returns `$DSH_HOME/skills`, or `~/.dsh/skills` when `DSH_HOME` is unset or blank.
 */
export function resolveSkillDir(env: Record<string, string | undefined> = process.env): string {
  return join(resolveDshHome(undefined, env), 'skills')
}

/** Host-side Skill Manager. */
export class SkillManager {
  readonly #skillDir: string
  readonly #skillsSh: SkillsShClient
  readonly #now: () => Date
  /** Serializes every operation that writes, so two never interleave. */
  #queue: Promise<unknown> = Promise.resolve()

  constructor(options: SkillManagerOptions) {
    this.#skillDir = options.skillDir
    this.#skillsSh = options.skillsSh ?? createSkillsShClient()
    this.#now = options.now ?? (() => new Date())
  }

  #exclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(task, task)
    this.#queue = run.catch(() => {})
    return run
  }

  /** @returns facts the Settings page shows about this manager. */
  info(): SkillManagerInfo {
    return { skillDir: this.#skillDir }
  }

  /**
   * Search skills.sh by keyword.
   * @param query - keyword of at least 2 characters (after trimming).
   * @param signal - aborts the request.
   * @returns up to 100 results.
   * @throws {SkillsShError} with a typed kind when skills.sh fails.
   */
  search(query: string, signal?: AbortSignal): Promise<SearchResponse> {
    return searchSkills(this.#skillsSh, query, signal)
  }

  /**
   * Read a skill's description and install count from its skills.sh page.
   * @param id - an Installable Skill ID.
   * @param signal - aborts the request.
   * @throws {SkillsShError} with a typed kind when skills.sh fails.
   */
  describe(id: string, signal?: AbortSignal): Promise<SkillDescription> {
    return describeSkill(this.#skillsSh, id, signal)
  }

  /** @returns every Managed skill in the Manifest. */
  async managed(): Promise<ManagedList> {
    return { skills: (await readManifest(this.#skillDir)).skills }
  }

  /**
   * Install a skill from its skills.sh Snapshot into `<skillDir>/<slug>`.
   *
   * An existing folder is replaced only with the matching overwrite intent:
   * `reinstall` for the same Managed skill, `conflict` for anything else.
   * Without it, nothing is downloaded and a confirmation is returned. The
   * Snapshot is written to a staging folder inside the DSH skill directory,
   * validated and hashed, then renamed into place; any failure before that
   * rename leaves the directory and the Manifest as they were.
   * @param id - an Installable Skill ID.
   * @param overwrite - what the user confirmed may be overwritten.
   * @param signal - aborts the download; ignored once files are being swapped in.
   * @throws {SkillsShError} when the download fails (`not-found` means Source gone).
   * @throws {InvalidSnapshotError} when the Snapshot is malformed or has an unsafe path.
   * @throws {SkillManagerError} for a reserved folder name.
   * @throws {ManifestError} when the Manifest cannot be read.
   */
  install(id: string, overwrite?: OverwriteIntent, signal?: AbortSignal): Promise<InstallResult> {
    return this.#exclusive(() => this.#install(id, overwrite, signal))
  }

  async #install(id: string, overwrite: OverwriteIntent | undefined, signal: AbortSignal | undefined): Promise<InstallResult> {
    if (!isInstallableSkillId(id)) throw new RangeError(`skill ${JSON.stringify(id)} is not installable via skills.sh`)
    const slash = id.lastIndexOf('/')
    const source = id.slice(0, slash)
    const folder = id.slice(slash + 1)
    // `.system`, dot-folders and the plugin's own files are never install targets, even with confirmation.
    if (folder.startsWith('.')) {
      throw new SkillManagerError('reserved-folder', `the folder name ${JSON.stringify(folder)} is reserved in the DSH skill directory`)
    }
    const skillDir = this.#skillDir
    const target = join(skillDir, folder)
    const { skills } = await readManifest(skillDir)
    const owner = skills.find(skill => sameFolder(skill.folder, folder))
    const occupied = await exists(target)
    if (owner !== undefined && owner.id !== id) {
      if (overwrite !== 'conflict') return { status: 'confirm', reason: 'conflict', folder, owner: { kind: 'managed', id: owner.id } }
    } else if (occupied) {
      const reason = owner === undefined ? 'conflict' : 'reinstall'
      if (overwrite !== reason) {
        return reason === 'reinstall'
          ? { status: 'confirm', reason, folder }
          : { status: 'confirm', reason, folder, owner: { kind: 'unmanaged' } }
      }
    }

    const snapshot = parseSnapshot(await this.#skillsSh.getJson(`/api/download/${id}`, signal))
    await mkdir(skillDir, { recursive: true })
    const staging = await mkdtemp(join(skillDir, STAGING_PREFIX))
    try {
      // Staged one level down, so DSH's watcher (depth 1) never sees a half-written SKILL.md.
      const payload = join(staging, 'skill')
      await writeSnapshot(payload, snapshot)
      const hashes = await hashSkillFolder(payload)
      signal?.throwIfAborted()

      const time = this.#now().toISOString()
      const previous = skills.find(skill => skill.id === id)
      const record: ManagedSkill = {
        id,
        source,
        folder,
        snapshotHash: snapshot.hash,
        localHash: hashes.localHash,
        files: hashes.files,
        installedAt: previous?.installedAt ?? time,
        updatedAt: time,
      }
      const backup = join(staging, 'previous')
      const replaced = await exists(target)
      if (replaced) await rename(target, backup)
      try {
        await rename(payload, target)
        try {
          // The folder now belongs to this Skill ID alone.
          await writeManifest(skillDir, [...skills.filter(skill => skill.id !== id && !sameFolder(skill.folder, folder)), record])
        } catch (error: unknown) {
          await rename(target, payload)
          throw error
        }
      } catch (error: unknown) {
        if (replaced) await rename(backup, target)
        throw error
      }
      return { status: 'installed', skill: record }
    } finally {
      await rm(staging, { recursive: true, force: true })
    }
  }
}
