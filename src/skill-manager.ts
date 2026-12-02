/**
 * The Skill Manager module: owns the DSH skill directory and talks to
 * skills.sh. Later tickets grow this interface (install, list, update,
 * uninstall); the Host route
 * stays a thin dispatch onto it (ADR-0002).
 */
import type { Stats } from 'node:fs'
import { lstat, mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { readManifest, writeManifest } from './manifest.ts'
import type { InstallConfirmation, InstallRequest, InstallResult, LocalState, ManagedList, ManagedSkill, ManagedSkillList, SearchResponse, SkillDescription, SkillManagerInfo, UninstallRequest, UninstallResult } from './protocol.ts'
import { parseSkillId } from './skill-id.ts'
import { InvalidSnapshotError, hashSkillFolder, parseSnapshot, writeSnapshot } from './snapshot.ts'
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

  constructor(readonly code: 'reserved-folder' | 'rollback-failed' | 'not-managed' | 'unsafe-folder', message: string) {
    super(message)
  }
}

/** Stat a path without following a symlink at it; undefined when nothing is there. */
async function lstatOrUndefined(path: string): Promise<Stats | undefined> {
  try {
    return await lstat(path)
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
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

  /**
   * The folder a Manifest entry may touch. The Manifest is a file on disk and
   * may have been edited by hand, so its folder must be exactly the Skill ID's
   * slug: a plain, non-dot name directly inside the DSH skill directory.
   * @returns the absolute folder path, or undefined when the entry is unsafe.
   */
  #folderOf(skill: ManagedSkill): string | undefined {
    const slug = parseSkillId(skill.id)?.slug
    if (slug === undefined || skill.folder !== slug || slug.startsWith('.')) return undefined
    return join(this.#skillDir, slug)
  }

  /** Compare a Managed skill's folder with its Local content hash. */
  async #localState(skill: ManagedSkill): Promise<LocalState> {
    const folder = this.#folderOf(skill)
    if (folder === undefined) return 'missing'
    const stat = await lstatOrUndefined(folder)
    if (stat === undefined) return 'missing'
    // A symlink or file in place of the folder is not what was installed.
    if (!stat.isDirectory()) return 'modified'
    try {
      return (await hashSkillFolder(folder)).localHash === skill.localHash ? 'unchanged' : 'modified'
    } catch (error: unknown) {
      if (error instanceof InvalidSnapshotError) return 'modified'
      // One unreadable folder (permissions, I/O) must not hide the other rows.
      return 'unreadable'
    }
  }

  /**
   * List every Managed skill with its local state. Unmanaged folders are never read.
   * @throws {ManifestError} when the Manifest cannot be read.
   */
  async list(): Promise<ManagedSkillList> {
    const { skills } = await readManifest(this.#skillDir)
    const sorted = [...skills].sort((a, b) => a.id.localeCompare(b.id))
    return { skills: await Promise.all(sorted.map(async skill => ({ skill, local: await this.#localState(skill) }))) }
  }

  /**
   * Uninstall a Managed skill: remove its folder and its Manifest entry.
   *
   * Without `confirmed`, or with local edits (or an unreadable folder) not
   * acknowledged by `discardEdits`, nothing is touched and a confirmation naming
   * the local state is returned. A skill that is missing locally loses only its
   * record; `recordOnly` asks for exactly that and never deletes a folder that
   * has come back. The folder is first
   * moved into a staging folder, so it disappears at once; if the Manifest then
   * cannot be written, it is moved back.
   * @param request - the Skill ID and what the user confirmed.
   * @throws {SkillManagerError} `not-managed` for an unknown Skill ID, `unsafe-folder` for a tampered entry.
   * @throws {ManifestError} when the Manifest cannot be read.
   */
  uninstall(request: UninstallRequest): Promise<UninstallResult> {
    return this.#exclusive(() => this.#uninstall(request))
  }

  async #uninstall({ id, confirmed, discardEdits, recordOnly }: UninstallRequest): Promise<UninstallResult> {
    const skillDir = this.#skillDir
    const { skills } = await readManifest(skillDir)
    const skill = skills.find(entry => entry.id === id)
    if (skill === undefined) throw new SkillManagerError('not-managed', `${id} is not a Managed skill`)
    const folder = this.#folderOf(skill)
    if (folder === undefined) {
      throw new SkillManagerError('unsafe-folder', `the Manifest entry for ${id} names the folder ${JSON.stringify(skill.folder)}, which Skill Manager will not touch`)
    }
    const local = await this.#localState(skill)
    const remaining = skills.filter(entry => entry !== skill)
    if (local === 'missing') {
      if (confirmed !== true) return { status: 'confirm', local }
      await writeManifest(skillDir, remaining)
      return { status: 'uninstalled' }
    }
    // Remove record never deletes files: a folder that came back needs a real uninstall.
    if (recordOnly === true) return { status: 'confirm', local }
    if (confirmed !== true || (local !== 'unchanged' && discardEdits !== true)) return { status: 'confirm', local }
    await this.#refuseSharedFolder(skill, skills, folder)

    const staging = await mkdtemp(join(skillDir, STAGING_PREFIX))
    const removed = join(staging, 'removed')
    let keepStaging = false
    const restore = async (): Promise<void> => {
      try {
        await rename(removed, folder)
      } catch {
        // The staged folder is now the only copy: keep it and say where it is.
        keepStaging = true
        throw new SkillManagerError('rollback-failed', `uninstall failed and the folder could not be put back; it is kept at ${removed}`)
      }
    }
    try {
      await rename(folder, removed)
      // An edit saved after the check but before the move is caught here, on the files actually staged.
      if (discardEdits !== true && !await this.#matches(skill, removed)) {
        await restore()
        return { status: 'confirm', local: 'modified' }
      }
      try {
        await writeManifest(skillDir, remaining)
      } catch (error: unknown) {
        await restore()
        throw error
      }
      return { status: 'uninstalled' }
    } finally {
      // A symlink is removed as a link; its target is never followed.
      if (!keepStaging) await rm(staging, { recursive: true, force: true }).catch(() => {})
    }
  }

  /** Whether a folder still matches a skill's Local content hash. */
  async #matches(skill: ManagedSkill, folder: string): Promise<boolean> {
    try {
      return (await hashSkillFolder(folder)).localHash === skill.localHash
    } catch {
      return false
    }
  }

  /** Refuse to delete a folder that another Manifest entry also resolves to (a case alias on a case-insensitive disk). */
  async #refuseSharedFolder(skill: ManagedSkill, skills: readonly ManagedSkill[], folder: string): Promise<void> {
    const stat = await lstatOrUndefined(folder)
    if (stat === undefined) return
    for (const other of skills) {
      if (other === skill || !sameFolder(other.folder, skill.folder)) continue
      const otherStat = await lstatOrUndefined(join(this.#skillDir, other.folder))
      if (otherStat !== undefined && otherStat.ino === stat.ino && otherStat.dev === stat.dev) {
        throw new SkillManagerError('unsafe-folder', `the folder ${JSON.stringify(skill.folder)} also belongs to ${other.id}; uninstall refused`)
      }
    }
  }

  /** @returns every Managed skill in the Manifest. */
  async managed(): Promise<ManagedList> {
    return { skills: (await readManifest(this.#skillDir)).skills }
  }

  /**
   * Install a skill from its skills.sh Snapshot into `<skillDir>/<slug>`.
   *
   * An existing folder is replaced only with the matching overwrite intent:
   * `reinstall` for the same Managed skill, `conflict` (naming the Managed
   * owner the user saw, if any) for anything else. Without it, nothing is
   * downloaded and a confirmation is returned. The Snapshot is written to a
   * staging folder inside the DSH skill directory, validated and hashed; the
   * folder and Manifest are then checked again, and only then is the Snapshot
   * renamed into place. Any failure before that leaves the directory and the
   * Manifest as they were.
   * @param request - an Installable Skill ID and what the user confirmed.
   * @param signal - aborts the download; ignored once files are being swapped in.
   * @throws {SkillsShError} when the download fails (`not-found` means Source gone).
   * @throws {InvalidSnapshotError} when the Snapshot is malformed or has an unsafe path.
   * @throws {SkillManagerError} for a reserved folder name, or a rollback that could not restore the old folder.
   * @throws {ManifestError} when the Manifest cannot be read.
   */
  install(request: InstallRequest, signal?: AbortSignal): Promise<InstallResult> {
    return this.#exclusive(() => this.#install(request, signal))
  }

  /** Read who owns the target folder now, and whether it exists. */
  async #inspect(folder: string): Promise<TargetState> {
    const { skills } = await readManifest(this.#skillDir)
    const stat = await lstatOrUndefined(join(this.#skillDir, folder))
    let owner = skills.find(skill => skill.folder === folder)
    // On a case-insensitive disk another spelling may name the same entry; on a case-sensitive one it does not.
    if (owner === undefined) {
      for (const skill of skills) {
        if (!sameFolder(skill.folder, folder)) continue
        const other = await lstatOrUndefined(join(this.#skillDir, skill.folder))
        // Same entry; or both absent, so the alias may be the same folder deleted by hand.
        const same = stat === undefined ? other === undefined : other !== undefined && other.ino === stat.ino && other.dev === stat.dev
        if (same) {
          owner = skill
          break
        }
      }
    }
    return { skills, owner, occupied: stat !== undefined }
  }

  async #install(request: InstallRequest, signal: AbortSignal | undefined): Promise<InstallResult> {
    const { id } = request
    const parts = parseSkillId(id)
    if (parts === undefined) throw new RangeError(`skill ${JSON.stringify(id)} is not installable via skills.sh`)
    const { source, slug: folder } = parts
    // `.system`, dot-folders and the plugin's own files are never install targets, even with confirmation.
    if (folder.startsWith('.')) {
      throw new SkillManagerError('reserved-folder', `the folder name ${JSON.stringify(folder)} is reserved in the DSH skill directory`)
    }
    const skillDir = this.#skillDir
    const target = join(skillDir, folder)
    const before = confirmationFor(request, folder, await this.#inspect(folder))
    if (before !== undefined) return before

    const snapshot = parseSnapshot(await this.#skillsSh.getJson(`/api/download/${id}`, signal))
    await mkdir(skillDir, { recursive: true })
    const staging = await mkdtemp(join(skillDir, STAGING_PREFIX))
    let keepStaging = false
    try {
      // Staged one level down, so DSH's watcher (depth 1) never sees a half-written SKILL.md.
      const payload = join(staging, 'skill')
      await writeSnapshot(payload, snapshot)
      const hashes = await hashSkillFolder(payload)
      signal?.throwIfAborted()

      // The folder or Manifest may have changed during the download: the confirmation must still hold.
      const state = await this.#inspect(folder)
      const after = confirmationFor(request, folder, state)
      if (after !== undefined) return after

      const time = this.#now().toISOString()
      const previous = state.skills.find(skill => skill.id === id)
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
      if (state.occupied) await rename(target, backup)
      try {
        await rename(payload, target)
        try {
          // The folder now belongs to this Skill ID alone.
          await writeManifest(skillDir, [...state.skills.filter(skill => skill.id !== id && skill !== state.owner), record])
        } catch (error: unknown) {
          await rename(target, payload)
          throw error
        }
      } catch (error: unknown) {
        if (state.occupied) {
          try {
            await rename(backup, target)
          } catch {
            // The backup is now the only copy of the old folder: keep it and say where it is.
            keepStaging = true
            throw new SkillManagerError('rollback-failed', `install failed and the previous folder could not be put back; it is kept at ${backup}`)
          }
        }
        throw error
      }
      return { status: 'installed', skill: record }
    } finally {
      // Cleanup trouble never turns a committed install (or an earlier failure) into a different outcome.
      if (!keepStaging) await rm(staging, { recursive: true, force: true }).catch(() => {})
    }
  }
}

/** The target folder as found on disk and in the Manifest. */
interface TargetState {
  readonly skills: readonly ManagedSkill[]
  /** The Managed skill whose folder is the target entry, if any. */
  readonly owner: ManagedSkill | undefined
  readonly occupied: boolean
}

/**
 * Decide whether an install may proceed.
 * @returns the confirmation to ask for, or undefined when the request's intent covers the current state.
 */
function confirmationFor(request: InstallRequest, folder: string, { owner, occupied }: TargetState): InstallConfirmation | undefined {
  if (owner !== undefined && owner.id !== request.id) {
    // The user must have confirmed replacing this very owner, not whoever held the folder earlier.
    const confirmed = request.overwrite === 'conflict' && request.owner === owner.id
    return confirmed ? undefined : { status: 'confirm', reason: 'conflict', folder, owner: { kind: 'managed', id: owner.id } }
  }
  if (!occupied) return undefined
  if (owner === undefined) {
    const confirmed = request.overwrite === 'conflict' && request.owner === undefined
    return confirmed ? undefined : { status: 'confirm', reason: 'conflict', folder, owner: { kind: 'unmanaged' } }
  }
  return request.overwrite === 'reinstall' ? undefined : { status: 'confirm', reason: 'reinstall', folder }
}
