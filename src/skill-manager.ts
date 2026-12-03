/**
 * The Skill Manager module: owns the DSH skill directory and the Manifest, and
 * talks to skills.sh. Its interface is search, describe, install, list,
 * check updates, update one, update all, uninstall and remove record, plus the
 * silent background checks. The Host route stays a thin dispatch onto it
 * (ADR-0002).
 */
import type { Stats } from 'node:fs'
import { lstat, mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { readManifest, writeManifest } from './manifest.ts'
import type { InstallConfirmation, InstallRequest, InstallResult, LocalState, ManagedList, ManagedSkill, ManagedSkillList, RemoteStatus, RpcErrorCode, SearchResponse, SkillDescription, SkillManagerInfo, UninstallRequest, UninstallResult, UpdateAllOutcome, UpdateAllRequest, UpdateAllResult, UpdateCheckFailure, UpdateCheckResult, UpdateRequest, UpdateResult, UpdateSummary } from './protocol.ts'
import { isInstallableSkillId, parseSkillId } from './skill-id.ts'
import { InvalidSnapshotError, hashSkillFolder, parseSnapshot, writeSnapshot, type Snapshot } from './snapshot.ts'
import { describeSkill, searchSkills } from './skills-sh/api.ts'
import { UpdateScheduler, type SchedulerClock } from './update-scheduler.ts'
import { SkillsShError, createSkillsShClient, type SkillsShClient } from './skills-sh/client.ts'

/** Construction options for {@link SkillManager}. */
export interface SkillManagerOptions {
  /** Absolute DSH skill directory; the only place the module may write. */
  readonly skillDir: string
  /** The network client for every skills.sh call; defaults to the official hosts. */
  readonly skillsSh?: SkillsShClient
  /** Clock for Manifest timestamps. */
  readonly now?: () => Date
  /** Timers for the background update checks. */
  readonly clock?: SchedulerClock
  /** Why the configured mirror URL was ignored, shown on the Settings page. */
  readonly mirrorError?: string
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
  readonly #mirrorError: string | undefined
  /** Last update check per Skill ID: the Snapshot hash skills.sh served, or null for Source gone. */
  readonly #remote = new Map<string, { readonly latestHash: string | null; readonly checkedAt: string; readonly ticket: number }>()
  readonly #scheduler: UpdateScheduler
  #checking: Promise<Omit<UpdateCheckResult, 'skills'>> | undefined
  #lastCheckedAt: string | null = null
  /** Orders Snapshot observations: a reply only counts if no later-started request has already reported. */
  #tickets = 0

  /** Record what a Snapshot request started with `ticket` saw, unless a newer request already did. */
  #observe(id: string, ticket: number, latestHash: string | null, checkedAt: string): void {
    const current = this.#remote.get(id)
    if (current === undefined || current.ticket < ticket) this.#remote.set(id, { latestHash, checkedAt, ticket })
  }
  /** Serializes every operation that writes, so two never interleave. */
  #queue: Promise<unknown> = Promise.resolve()

  constructor(options: SkillManagerOptions) {
    this.#skillDir = options.skillDir
    this.#skillsSh = options.skillsSh ?? createSkillsShClient()
    this.#now = options.now ?? (() => new Date())
    this.#mirrorError = options.mirrorError
    // One freshness clock for manual and scheduled checks: the time the last check completed.
    this.#scheduler = new UpdateScheduler(() => this.#checkRemote(), options.clock, () => {
      const last = this.#lastCheckedAt
      return last === null ? null : Date.parse(last)
    })
  }

  #exclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(task, task)
    this.#queue = run.catch(() => {})
    return run
  }

  /** @returns facts the Settings page shows about this manager. */
  info(): SkillManagerInfo {
    return this.#mirrorError === undefined ? { skillDir: this.#skillDir } : { skillDir: this.#skillDir, mirrorError: this.#mirrorError }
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
    return { skills: await Promise.all(sorted.map(async skill => ({ skill, local: await this.#localState(skill), remote: this.#remoteOf(skill) }))) }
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
    const remaining = skills.filter(entry => entry !== skill)
    if (folder === undefined) {
      // A tampered or non-Installable record can still lose its entry; its folder is never touched.
      if (recordOnly !== true) {
        throw new SkillManagerError('unsafe-folder', `the Manifest entry for ${id} names the folder ${JSON.stringify(skill.folder)}, which Skill Manager will not touch`)
      }
      if (confirmed !== true) return { status: 'confirm', local: 'missing' }
      await writeManifest(skillDir, remaining)
      return { status: 'uninstalled' }
    }
    const local = await this.#localState(skill)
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
      if (discardEdits !== true && !await folderMatches(removed, skill.localHash)) {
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
   * Manifest as they were. Only that final check and swap holds the write
   * lock, so a slow download never holds up other writes.
   * @param request - an Installable Skill ID and what the user confirmed.
   * @param signal - aborts the download; ignored once files are being swapped in.
   * @throws {SkillsShError} when the download fails (`not-found` means Source gone).
   * @throws {InvalidSnapshotError} when the Snapshot is malformed or has an unsafe path.
   * @throws {SkillManagerError} for a reserved folder name, or a rollback that could not restore the old folder.
   * @throws {ManifestError} when the Manifest cannot be read.
   */
  install(request: InstallRequest, signal?: AbortSignal): Promise<InstallResult> {
    // Without an expected hash, #install never reports 'edited'.
    return this.#install(request, signal) as Promise<InstallResult>
  }

  /**
   * Download and validate a Snapshot. A not-found answer marks the skill Source gone.
   * @throws {SkillsShError} or {InvalidSnapshotError}.
   */
  async #download(id: string, signal: AbortSignal | undefined): Promise<{ readonly snapshot: Snapshot; readonly ticket: number }> {
    const ticket = ++this.#tickets
    try {
      return { snapshot: parseSnapshot(await this.#skillsSh.getJson(`/api/download/${id}`, signal)), ticket }
    } catch (error: unknown) {
      if (error instanceof SkillsShError && error.kind === 'not-found') this.#observe(id, ticket, null, this.#now().toISOString())
      throw error
    }
  }

  /** What a skill's last update check says, derived against its current record. */
  #remoteOf(skill: ManagedSkill): RemoteStatus | null {
    const check = this.#remote.get(skill.id)
    if (check === undefined) return null
    const state = check.latestHash === null ? 'source-gone' : check.latestHash === skill.snapshotHash ? 'up-to-date' : 'update-available'
    return { state, checkedAt: check.checkedAt }
  }

  /**
   * Check every Managed skill for an update: download its current Snapshot and
   * compare the Snapshot hash. Not found marks it Source gone. Any other failure
   * is reported per skill and leaves its last known state unchanged. Nothing on
   * disk changes. Results stay in memory and are served by {@link list}.
   * A check already running (from the page or the schedule) is joined.
   * @returns the check time, the per-skill failures and the refreshed list.
   */
  async checkUpdates(): Promise<UpdateCheckResult> {
    const { checkedAt, failed } = await this.#checkRemote()
    // Local states are built only for a caller that shows them, never for the silent schedule.
    return { checkedAt, failed, skills: (await this.list()).skills }
  }

  /** The remote half of a check, shared by the page and the schedule: one at a time, later callers join. */
  #checkRemote(): Promise<Omit<UpdateCheckResult, 'skills'>> {
    this.#checking ??= this.#runCheck().finally(() => { this.#checking = undefined })
    return this.#checking
  }

  async #runCheck(): Promise<Omit<UpdateCheckResult, 'skills'>> {
    const { skills } = await readManifest(this.#skillDir)
    const checkedAt = this.#now().toISOString()
    const failed: UpdateCheckFailure[] = []
    // Skills sent to skills.sh, and how many of them got an answer (a Snapshot or not-found).
    let attempted = 0
    let answered = 0
    for (const skill of skills) {
      // A hand-edited record for another kind of Source is never sent to the download API (ADR-0001).
      if (!isInstallableSkillId(skill.id)) {
        failed.push({ id: skill.id, code: 'skill-manager/bad-request', message: 'not an Installable Skill ID' })
        continue
      }
      attempted++
      try {
        const { snapshot, ticket } = await this.#download(skill.id, undefined)
        this.#observe(skill.id, ticket, snapshot.hash, checkedAt)
        answered++
      } catch (error: unknown) {
        // Not found was recorded as Source gone by #download.
        if (error instanceof SkillsShError && error.kind === 'not-found') answered++
        else failed.push({ id: skill.id, ...describeFailure(error) })
      }
    }
    // A check that reached skills.sh for no skill at all (offline, skills.sh down) is not fresh:
    // opening the page must try again rather than wait out the staleness window.
    if (attempted === 0 || answered > 0) this.#lastCheckedAt = checkedAt
    return { checkedAt, failed }
  }

  /**
   * Cheap facts for the nav badge and the tab: no folder is hashed, nothing is downloaded.
   * @param refresh - the Settings page opened: start a background check if the last one is
   *   older than an hour (or there was none). The answer does not wait for it.
   */
  async summary(refresh = false): Promise<UpdateSummary> {
    if (refresh) void this.#scheduler.refreshIfStale()
    // Read before any await: the page polls until this turns false, so it must not miss a check that just started.
    const checking = this.#checking !== undefined
    const { skills } = await readManifest(this.#skillDir)
    const updates = skills.filter(skill => this.#remoteOf(skill)?.state === 'update-available').length
    return { updates, lastCheckedAt: this.#lastCheckedAt, checking: checking || this.#checking !== undefined }
  }

  /**
   * Start the silent background checks (about 10 s after start, then every 6 h).
   * @returns stops them.
   */
  startBackgroundChecks(): () => void {
    this.#scheduler.start()
    return () => { this.#scheduler.stop() }
  }

  /**
   * Update all: without `confirmed`, list every skill with an update available
   * (with its local state, so the one confirmation can flag local edits).
   * With `confirmed`, update the listed `ids` one by one, each atomically,
   * continuing past failures; a skill edited since the confirmation, and not in
   * `discardEdits`, is skipped and reported as needing its own confirmation.
   * @param request - what the user confirmed.
   * @returns the confirmation list, or a per-skill summary.
   */
  async updateAll(request: UpdateAllRequest): Promise<UpdateAllResult> {
    if (request.confirmed !== true) {
      const { skills } = await this.list()
      return { status: 'confirm', skills: skills.filter(entry => entry.remote?.state === 'update-available').map(entry => ({ id: entry.skill.id, local: entry.local })) }
    }
    const results: UpdateAllOutcome[] = []
    for (const id of request.ids ?? []) {
      try {
        const result = await this.update({ id, confirmed: true, ...request.discardEdits?.includes(id) === true ? { discardEdits: true } : {} })
        results.push(result.status === 'updated' ? { id, outcome: 'updated' } : { id, outcome: 'confirm', local: result.local })
      } catch (error: unknown) {
        results.push({ id, outcome: 'failed', ...describeFailure(error) })
      }
    }
    return { status: 'done', results }
  }

  /**
   * Update one Managed skill to its current Snapshot, replacing the folder atomically.
   *
   * Without `confirmed`, or with local edits (or an unreadable folder) not
   * acknowledged by `discardEdits`, nothing changes and a confirmation naming
   * the local state is returned. Any failure leaves the previous folder and
   * Manifest entry as they were.
   * @param request - the Skill ID and what the user confirmed.
   * @param signal - aborts the download.
   * @throws {SkillsShError} (`not-found` also marks the skill Source gone), {InvalidSnapshotError},
   *   {SkillManagerError} (`not-managed`, `unsafe-folder`, `rollback-failed`), {ManifestError}.
   */
  update(request: UpdateRequest, signal?: AbortSignal): Promise<UpdateResult> {
    // The download runs outside the write lock; #install takes it for the swap.
    return this.#update(request, signal)
  }

  async #update({ id, confirmed, discardEdits }: UpdateRequest, signal: AbortSignal | undefined): Promise<UpdateResult> {
    const { skills } = await readManifest(this.#skillDir)
    const skill = skills.find(entry => entry.id === id)
    if (skill === undefined) throw new SkillManagerError('not-managed', `${id} is not a Managed skill`)
    if (this.#folderOf(skill) === undefined) {
      throw new SkillManagerError('unsafe-folder', `the Manifest entry for ${id} names the folder ${JSON.stringify(skill.folder)}, which Skill Manager will not touch`)
    }
    const local = await this.#localState(skill)
    if (confirmed !== true || ((local === 'modified' || local === 'unreadable') && discardEdits !== true)) return { status: 'confirm', local }
    // Unless the user accepted losing edits, whatever folder is replaced must hold exactly the recorded files,
    // even one that was missing when the update started and came back meanwhile.
    const expected = discardEdits === true ? undefined : skill.localHash
    await this.#refuseSharedFolder(skill, skills, join(this.#skillDir, skill.folder))
    const result = await this.#install({ id, overwrite: 'reinstall' }, signal, expected, async ({ skills: now }) => {
      // Checked again under the write lock: an uninstall that ran during the download must not be undone.
      const current = now.find(entry => entry.id === id)
      if (current === undefined) throw new SkillManagerError('not-managed', `${id} is not a Managed skill`)
      await this.#refuseSharedFolder(current, now, join(this.#skillDir, current.folder))
    })
    if (result === 'edited') return { status: 'confirm', local: 'modified' }
    // The folder changed hands meanwhile; the search tab explains the Conflict.
    if (result.status === 'confirm') throw new SkillManagerError('unsafe-folder', `the folder ${JSON.stringify(skill.folder)} no longer belongs to ${id}`)
    return { status: 'updated', skill: result.skill }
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

  /**
   * @param expectLocalHash - for an update: the folder being replaced must still hold exactly
   *   these files (checked on the copy moved aside), or nothing changes and `'edited'` is returned.
   * @param beforeCommit - extra checks run under the write lock on the current state, before the swap; may throw.
   */
  async #install(
    request: InstallRequest,
    signal: AbortSignal | undefined,
    expectLocalHash?: string,
    beforeCommit?: (state: TargetState) => Promise<void>,
  ): Promise<InstallResult | 'edited'> {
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

    const { snapshot, ticket } = await this.#download(id, signal)
    await mkdir(skillDir, { recursive: true })
    const staging = await mkdtemp(join(skillDir, STAGING_PREFIX))
    let keepStaging = false
    try {
      // Staged one level down, so DSH's watcher (depth 1) never sees a half-written SKILL.md.
      const payload = join(staging, 'skill')
      await writeSnapshot(payload, snapshot)
      const hashes = await hashSkillFolder(payload)
      signal?.throwIfAborted()
      return await this.#exclusive(async (): Promise<InstallResult | 'edited'> => {
        signal?.throwIfAborted()
        // The folder or Manifest may have changed during the download: the confirmation must still hold.
        const state = await this.#inspect(folder)
        await beforeCommit?.(state)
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
        // An edit saved since the user confirmed stops the update. The live folder is hashed in
        // place, so it stays available to DSH while it is read; the swap below is two renames.
        if (state.occupied && expectLocalHash !== undefined && !await folderMatches(target, expectLocalHash)) return 'edited'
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
        this.#observe(id, ticket, snapshot.hash, time)
        return { status: 'installed', skill: record }
      })
    } finally {
      // Cleanup trouble never turns a committed install (or an earlier failure) into a different outcome.
      if (!keepStaging) await rm(staging, { recursive: true, force: true }).catch(() => {})
    }
  }
}

/** Whether a folder still holds exactly the files of a Local content hash. */
async function folderMatches(folder: string, localHash: string): Promise<boolean> {
  try {
    return (await hashSkillFolder(folder)).localHash === localHash
  } catch {
    return false
  }
}

/** A failed check's code and message, as the route would report it. */
function describeFailure(error: unknown): { readonly code: RpcErrorCode; readonly message: string } {
  const message = error instanceof Error ? error.message : String(error)
  if (error instanceof SkillsShError) return { code: `skills-sh/${error.kind}`, message }
  if (error instanceof InvalidSnapshotError) return { code: 'skill-manager/invalid-snapshot', message }
  return { code: 'skill-manager/internal', message }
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
