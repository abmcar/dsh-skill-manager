/**
 * Wire contract shared by the Host and the browser halves. Browser-safe: it
 * holds only constants and types, so the client bundle can inline it.
 *
 * Transport (ADR-0002): one exact owner-only POST route on DSH's shared `/api`
 * channel. The request body is a {@link RpcRequest} envelope and the response
 * body is always a {@link RpcResult}.
 */

/** Absolute path of the plugin's route, below DSH's shared `/api` channel. */
export const ROUTE_PATH = '/api/skill-manager'

/** Facts about the Skill Manager returned by the `info` method. */
export interface SkillManagerInfo {
  /** Absolute path of the DSH skill directory (`$DSH_HOME` or `~/.dsh`, plus `/skills`). */
  readonly skillDir: string
  /** Why the configured skills.sh mirror URL was ignored (the official hosts are used instead); absent when it is fine or unset. */
  readonly mirrorError?: string
}

/**
 * Whether a value has the shape of {@link SkillManagerInfo}.
 * @param value - an untrusted `info` result value.
 * @returns true when `skillDir` is a string and `mirrorError`, if present, is a string.
 */
export function isSkillManagerInfo(value: unknown): value is SkillManagerInfo {
  if (typeof value !== 'object' || value === null) return false
  const { skillDir, mirrorError } = value as { skillDir?: unknown; mirrorError?: unknown }
  return typeof skillDir === 'string' && (mirrorError === undefined || typeof mirrorError === 'string')
}

/** Shortest search keyword skills.sh accepts. */
export const MIN_QUERY_LENGTH = 2

/** Longest search keyword the plugin forwards. */
export const MAX_QUERY_LENGTH = 200

/** One skills.sh search result. */
export interface SearchResult {
  /** Skill ID, `<source>/<slug>`. */
  readonly id: string
  /** Source: a GitHub `owner/repo`, or another kind such as a domain. */
  readonly source: string
  readonly slug: string
  /** Display name (may differ from the slug). */
  readonly name: string
  /** Install count from the search index. */
  readonly installs: number
  /** Whether the Source is GitHub-backed, so skills.sh can serve a page, a description and a download. */
  readonly installable: boolean
  /** skills.sh page, built from the Skill ID. */
  readonly pageUrl: string
}

/** Result of a `search` call. */
export interface SearchResponse {
  /** The keyword, trimmed, that was searched. */
  readonly query: string
  readonly results: readonly SearchResult[]
}

/** Details from a skill's skills.sh page structured data. Any field may be missing. */
export interface SkillDescription {
  readonly id: string
  readonly description: string | null
  readonly installs: number | null
  readonly publisher: string | null
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/**
 * Whether a value has the shape of a {@link SearchResponse}.
 * @param value - an untrusted `search` result value.
 */
export function isSearchResponse(value: unknown): value is SearchResponse {
  if (!isObject(value) || typeof value.query !== 'string' || !Array.isArray(value.results)) return false
  return value.results.every((result: unknown) => isObject(result)
    && typeof result.id === 'string' && typeof result.source === 'string' && typeof result.slug === 'string'
    && typeof result.name === 'string' && typeof result.installs === 'number'
    && typeof result.installable === 'boolean' && typeof result.pageUrl === 'string')
}

/**
 * Whether a value has the shape of a {@link SkillDescription}.
 * @param value - an untrusted `describe` result value.
 */
export function isSkillDescription(value: unknown): value is SkillDescription {
  const nullable = (field: unknown, type: 'string' | 'number') => field === null || typeof field === type
  return isObject(value) && typeof value.id === 'string' && nullable(value.description, 'string')
    && nullable(value.installs, 'number') && nullable(value.publisher, 'string')
}

/** One Managed skill, as the Manifest records it. */
export interface ManagedSkill {
  /** Skill ID, `owner/repo/slug`. */
  readonly id: string
  /** Source, the GitHub `owner/repo`. */
  readonly source: string
  /** Folder name inside the DSH skill directory (the slug). */
  readonly folder: string
  /** skills.sh's Snapshot hash the files were installed from. */
  readonly snapshotHash: string
  /** Local content hash of the files as written. */
  readonly localHash: string
  /** sha256 of each file as written, by relative POSIX path. */
  readonly files: Readonly<Record<string, string>>
  /** ISO 8601 time of the first install. */
  readonly installedAt: string
  /** ISO 8601 time of the last install or update. */
  readonly updatedAt: string
}

/**
 * What the user confirmed may be overwritten. Without it the Host never
 * replaces an existing folder; it answers with a {@link InstallConfirmation}.
 * - `reinstall`: the folder holds the same Managed skill.
 * - `conflict`: the folder holds an unmanaged skill, or a Managed skill with another Skill ID.
 */
export const OVERWRITE_INTENTS = ['reinstall', 'conflict'] as const

/** One of {@link OVERWRITE_INTENTS}. */
export type OverwriteIntent = typeof OVERWRITE_INTENTS[number]

/** Payload of an `install` call. */
export interface InstallRequest {
  /** An Installable Skill ID. */
  readonly id: string
  /** What the user confirmed may be overwritten; absent on a first attempt. */
  readonly overwrite?: OverwriteIntent
  /**
   * With `conflict`: the Skill ID of the Managed owner named in the confirmation
   * the user accepted; absent when it named an unmanaged folder. A different
   * owner now means a new confirmation.
   */
  readonly owner?: string
}

/** Who currently owns a Conflict's folder. */
export type ConflictOwner =
  | { readonly kind: 'unmanaged' }
  | { readonly kind: 'managed'; readonly id: string }

/** The install needs the user's confirmation first; nothing was downloaded or written. */
export type InstallConfirmation =
  | { readonly status: 'confirm'; readonly reason: 'reinstall'; readonly folder: string }
  | { readonly status: 'confirm'; readonly reason: 'conflict'; readonly folder: string; readonly owner: ConflictOwner }

/** Result of an `install` call. */
export type InstallResult =
  | { readonly status: 'installed'; readonly skill: ManagedSkill }
  | InstallConfirmation

/** Result of a `managed` call: every Managed skill. */
export interface ManagedList {
  readonly skills: readonly ManagedSkill[]
}

const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
/** Whether a value is a plain JSON object (not null, not an array). */
export const isRecord = (value: unknown): value is Record<string, unknown> => isObject(value) && !Array.isArray(value)

/**
 * Whether a value has the shape of a {@link ManagedSkill}.
 * @param value - an untrusted Manifest entry or result value.
 */
export function isManagedSkill(value: unknown): value is ManagedSkill {
  if (!isRecord(value)) return false
  const { id, source, folder, snapshotHash, localHash, files, installedAt, updatedAt } = value
  return isText(id) && isText(source) && isText(folder) && isText(snapshotHash) && isText(localHash)
    && isRecord(files) && Object.values(files).every(isText) && isText(installedAt) && isText(updatedAt)
}

/**
 * Whether a value has the shape of an {@link InstallResult}.
 * @param value - an untrusted `install` result value.
 */
export function isInstallResult(value: unknown): value is InstallResult {
  if (!isRecord(value)) return false
  if (value.status === 'installed') return isManagedSkill(value.skill)
  if (value.status !== 'confirm' || !isText(value.folder)) return false
  if (value.reason === 'reinstall') return true
  const { owner } = value
  return value.reason === 'conflict' && isRecord(owner)
    && (owner.kind === 'unmanaged' || (owner.kind === 'managed' && isText(owner.id)))
}

/**
 * Whether a value has the shape of a {@link ManagedList}.
 * @param value - an untrusted `managed` result value.
 */
export function isManagedList(value: unknown): value is ManagedList {
  return isRecord(value) && Array.isArray(value.skills) && value.skills.every(isManagedSkill)
}

/**
 * A Managed skill's files compared with the Manifest:
 * - `unchanged`: they match the Local content hash.
 * - `modified`: Locally modified (edited, added, removed or replaced entries).
 * - `missing`: Missing locally (the folder is gone, or the record is unusable).
 * - `unreadable`: the folder exists but could not be read (permissions, I/O).
 */
export type LocalState = 'unchanged' | 'modified' | 'missing' | 'unreadable'

/**
 * What the last update check found for a Managed skill:
 * - `up-to-date`: skills.sh serves the Snapshot hash it was installed from.
 * - `update-available`: skills.sh serves a different Snapshot hash.
 * - `source-gone`: skills.sh no longer serves it (Source gone); the local copy stays.
 */
export type RemoteState = 'up-to-date' | 'update-available' | 'source-gone'

/** A Managed skill's last update check result. */
export interface RemoteStatus {
  readonly state: RemoteState
  /** ISO 8601 time of the check. */
  readonly checkedAt: string
}

/** One row of the Installed list. */
export interface ManagedSkillStatus {
  readonly skill: ManagedSkill
  readonly local: LocalState
  /** Null until an install, update or check has seen this skill's Snapshot since the Host started. */
  readonly remote: RemoteStatus | null
}

/** One skill a check could not look at; its last known state is kept. */
export interface UpdateCheckFailure {
  readonly id: string
  readonly code: RpcErrorCode
  readonly message: string
}

/** Result of a `checkUpdates` call. */
export interface UpdateCheckResult {
  readonly checkedAt: string
  readonly failed: readonly UpdateCheckFailure[]
  /** The Installed list after the check. */
  readonly skills: readonly ManagedSkillStatus[]
}

/** Payload of an `update` call. Nothing changes without `confirmed`. */
export interface UpdateRequest {
  readonly id: string
  readonly confirmed?: boolean
  /** The user was warned the skill is Locally modified (or unreadable) and accepted losing the edits. */
  readonly discardEdits?: boolean
}

/** Result of an `update` call. */
export type UpdateResult =
  | { readonly status: 'updated'; readonly skill: ManagedSkill }
  | { readonly status: 'confirm'; readonly local: LocalState }

/** Result of a `list` call: every Managed skill with its state, by Skill ID. */
export interface ManagedSkillList {
  readonly skills: readonly ManagedSkillStatus[]
}

/** Payload of an `uninstall` call. Nothing is deleted without `confirmed`. */
export interface UninstallRequest {
  readonly id: string
  /** The user confirmed the uninstall. */
  readonly confirmed?: boolean
  /** The user was warned the skill is Locally modified (or unreadable) and accepted losing the files. */
  readonly discardEdits?: boolean
  /** Remove only the Manifest entry of a skill missing locally; never deletes files. */
  readonly recordOnly?: boolean
}

/** Result of an `uninstall` call. */
export type UninstallResult =
  | { readonly status: 'uninstalled' }
  /** Ask the user first; `local` says what the confirmation must warn about. */
  | { readonly status: 'confirm'; readonly local: LocalState }

const LOCAL_STATES: readonly unknown[] = ['unchanged', 'modified', 'missing', 'unreadable'] satisfies readonly LocalState[]

/**
 * Whether a value has the shape of a {@link ManagedSkillList}.
 * @param value - an untrusted `list` result value.
 */
export function isManagedSkillList(value: unknown): value is ManagedSkillList {
  return isRecord(value) && Array.isArray(value.skills) && value.skills.every(isManagedSkillStatus)
}

const REMOTE_STATES: readonly unknown[] = ['up-to-date', 'update-available', 'source-gone'] satisfies readonly RemoteState[]

function isManagedSkillStatus(entry: unknown): entry is ManagedSkillStatus {
  if (!isRecord(entry) || !isManagedSkill(entry.skill) || !LOCAL_STATES.includes(entry.local)) return false
  const { remote } = entry
  return remote === null || (isRecord(remote) && REMOTE_STATES.includes(remote.state) && isText(remote.checkedAt))
}

/**
 * Whether a value has the shape of an {@link UpdateCheckResult}.
 * @param value - an untrusted `checkUpdates` result value.
 */
export function isUpdateCheckResult(value: unknown): value is UpdateCheckResult {
  return isRecord(value) && isText(value.checkedAt) && Array.isArray(value.failed)
    && value.failed.every((entry: unknown) => isRecord(entry) && isText(entry.id) && isText(entry.code) && typeof entry.message === 'string')
    && Array.isArray(value.skills) && value.skills.every(isManagedSkillStatus)
}

/**
 * Whether a value has the shape of an {@link UpdateResult}.
 * @param value - an untrusted `update` result value.
 */
export function isUpdateResult(value: unknown): value is UpdateResult {
  return isRecord(value) && ((value.status === 'updated' && isManagedSkill(value.skill)) || (value.status === 'confirm' && LOCAL_STATES.includes(value.local)))
}

/**
 * Whether a value has the shape of an {@link UninstallResult}.
 * @param value - an untrusted `uninstall` result value.
 */
export function isUninstallResult(value: unknown): value is UninstallResult {
  return isRecord(value) && (value.status === 'uninstalled' || (value.status === 'confirm' && LOCAL_STATES.includes(value.local)))
}

/** Cheap facts for the nav badge: no folder hashing, no download. */
export interface UpdateSummary {
  /** Managed skills whose last check found an update. */
  readonly updates: number
  readonly lastCheckedAt: string | null
  /** Whether a check (manual or background) is running. */
  readonly checking: boolean
}

/** Payload of an `updateAll` call. */
export interface UpdateAllRequest {
  /** Without it, the Host only lists what would be updated. */
  readonly confirmed?: boolean
  /** The Skill IDs the user saw in the confirmation. */
  readonly ids?: readonly string[]
  /** Of those, the Locally modified ones whose edits the user accepted losing. */
  readonly discardEdits?: readonly string[]
}

/** One skill's outcome in Update all. */
export type UpdateAllOutcome =
  | { readonly id: string; readonly outcome: 'updated' }
  /** Edited since the confirmation: not updated; needs its own confirmation. */
  | { readonly id: string; readonly outcome: 'confirm'; readonly local: LocalState }
  | { readonly id: string; readonly outcome: 'failed'; readonly code: RpcErrorCode; readonly message: string }

/** Result of an `updateAll` call. */
export type UpdateAllResult =
  | { readonly status: 'confirm'; readonly skills: ReadonlyArray<{ readonly id: string; readonly local: LocalState }> }
  | { readonly status: 'done'; readonly results: readonly UpdateAllOutcome[] }

/**
 * Whether a value has the shape of an {@link UpdateSummary}.
 * @param value - an untrusted `summary` result value.
 */
export function isUpdateSummary(value: unknown): value is UpdateSummary {
  return isRecord(value) && typeof value.updates === 'number' && (value.lastCheckedAt === null || isText(value.lastCheckedAt)) && typeof value.checking === 'boolean'
}

/**
 * Whether a value has the shape of an {@link UpdateAllResult}.
 * @param value - an untrusted `updateAll` result value.
 */
export function isUpdateAllResult(value: unknown): value is UpdateAllResult {
  if (!isRecord(value)) return false
  if (value.status === 'confirm') {
    return Array.isArray(value.skills) && value.skills.every((entry: unknown) => isRecord(entry) && isText(entry.id) && LOCAL_STATES.includes(entry.local))
  }
  return value.status === 'done' && Array.isArray(value.results) && value.results.every((entry: unknown) => isRecord(entry) && isText(entry.id)
    && (entry.outcome === 'updated' || (entry.outcome === 'confirm' && LOCAL_STATES.includes(entry.local))
      || (entry.outcome === 'failed' && isText(entry.code) && typeof entry.message === 'string')))
}

/** Every method: its request payload and its success value. */
export interface RpcMethods {
  info: { readonly request: undefined; readonly response: SkillManagerInfo }
  search: { readonly request: { readonly query: string }; readonly response: SearchResponse }
  describe: { readonly request: { readonly id: string }; readonly response: SkillDescription }
  install: { readonly request: InstallRequest; readonly response: InstallResult }
  managed: { readonly request: undefined; readonly response: ManagedList }
  list: { readonly request: undefined; readonly response: ManagedSkillList }
  uninstall: { readonly request: UninstallRequest; readonly response: UninstallResult }
  checkUpdates: { readonly request: undefined; readonly response: UpdateCheckResult }
  update: { readonly request: UpdateRequest; readonly response: UpdateResult }
  updateAll: { readonly request: UpdateAllRequest; readonly response: UpdateAllResult }
  summary: { readonly request: { readonly refresh?: boolean } | undefined; readonly response: UpdateSummary }
}

/** Name of one method. */
export type RpcMethod = keyof RpcMethods

/** Request body POSTed to {@link ROUTE_PATH}. */
export interface RpcRequest<M extends RpcMethod = RpcMethod> {
  readonly method: M
  readonly payload?: RpcMethods[M]['request']
}

/**
 * Whether a `content-type` header names JSON.
 * @param header - raw header value, or null when absent.
 * @returns true for `application/json`, ignoring parameters and case.
 */
export function isJsonMediaType(header: string | null): boolean {
  return header?.split(';', 1)[0]?.trim().toLowerCase() === 'application/json'
}

/**
 * Whether a parsed body has the shape of an {@link RpcResult}.
 * @param body - parsed JSON.
 * @returns true for `{ ok: true, value }` or `{ ok: false, error: { code, message } }`.
 */
export function isRpcResult(body: unknown): body is RpcResult<unknown> {
  if (typeof body !== 'object' || body === null) return false
  const { ok, error } = body as { ok?: unknown; error?: unknown }
  if (ok === true) return 'value' in body
  if (ok !== false || typeof error !== 'object' || error === null) return false
  const { code, message } = error as { code?: unknown; message?: unknown }
  return typeof code === 'string' && typeof message === 'string'
}

/** Error codes a failed result carries. `skills-sh/*` are the network client's typed outcomes. */
export type RpcErrorCode =
  | 'skill-manager/bad-request'
  | 'skill-manager/unknown-method'
  | 'skill-manager/internal'
  | 'skill-manager/cancelled'
  | 'skill-manager/reserved-folder'
  | 'skill-manager/rollback-failed'
  | 'skill-manager/not-managed'
  | 'skill-manager/unsafe-folder'
  | 'skill-manager/invalid-snapshot'
  | 'skill-manager/manifest'
  | 'skills-sh/network'
  | 'skills-sh/rate-limited'
  | 'skills-sh/not-found'
  | 'skills-sh/bad-response'

/** Failure carried by a result. */
export interface RpcError {
  readonly code: RpcErrorCode
  readonly message: string
  /** For a `skills-sh/*` failure: how long skills.sh asked to wait (`Retry-After`), when it said. */
  readonly retryAfterMs?: number
}

/** Response body of {@link ROUTE_PATH}. */
export type RpcResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: RpcError }
