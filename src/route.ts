/**
 * The plugin's Host route: an exact POST route on DSH's shared `/api` channel
 * (ADR-0002). DSH admits only owner peers to exact `/api` routes; this module
 * validates the request envelope and dispatches it thinly onto the
 * {@link SkillManager}. No business logic lives here.
 */
import type { ConnectionFetchRoute, HostConnectionFetch } from '@deepseek-ai/dsh-client-connection'
import { MAX_QUERY_LENGTH, MIN_QUERY_LENGTH, OVERWRITE_INTENTS, ROUTE_PATH, isJsonMediaType, type InstallRequest, type OverwriteIntent, type UninstallRequest, type UpdateAllRequest, type UpdateRequest, type RpcErrorCode, type RpcMethod, type RpcMethods, type RpcResult } from './protocol.ts'
import { isInstallableSkillId } from './skill-id.ts'
import { ManifestError } from './manifest.ts'
import { SkillManagerError, type SkillManager } from './skill-manager.ts'
import { InvalidSnapshotError } from './snapshot.ts'
import { SkillsShError } from './skills-sh/client.ts'

/** A method's payload validator and its dispatch onto the Skill Manager. */
interface MethodEntry<M extends RpcMethod> {
  /** @returns the payload, or an error message when the payload is invalid. */
  readonly parse: (payload: unknown) => { readonly ok: true; readonly value: RpcMethods[M]['request'] } | { readonly ok: false; readonly message: string }
  readonly run: (manager: SkillManager, payload: RpcMethods[M]['request'], signal: AbortSignal) =>
    Promise<RpcMethods[M]['response']> | RpcMethods[M]['response']
}

const noPayload = (payload: unknown) => payload === undefined || payload === null
  ? { ok: true as const, value: undefined }
  : { ok: false as const, message: 'this method takes no payload' }

type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string }

/** Read one string field of an object payload. */
function stringField(payload: unknown, field: string): Parsed<string> {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return { ok: false, message: `payload must be an object with a string ${field}` }
  }
  const value = (payload as Record<string, unknown>)[field]
  return typeof value === 'string' ? { ok: true, value } : { ok: false, message: `${field} must be a string` }
}

function parseSearch(payload: unknown): Parsed<{ readonly query: string }> {
  const query = stringField(payload, 'query')
  if (!query.ok) return query
  const { length } = query.value.trim()
  return length >= MIN_QUERY_LENGTH && length <= MAX_QUERY_LENGTH
    ? { ok: true, value: { query: query.value } }
    : { ok: false, message: `query must be ${MIN_QUERY_LENGTH} to ${MAX_QUERY_LENGTH} characters` }
}

function parseSkillIdPayload(payload: unknown): Parsed<{ readonly id: string }> {
  const id = stringField(payload, 'id')
  if (!id.ok) return id
  return isInstallableSkillId(id.value)
    ? { ok: true, value: { id: id.value } }
    : { ok: false, message: 'id must be an installable owner/repo/slug Skill ID' }
}

const isOverwriteIntent = (value: unknown): value is OverwriteIntent => (OVERWRITE_INTENTS as readonly unknown[]).includes(value)

function parseInstall(payload: unknown): Parsed<InstallRequest> {
  const id = parseSkillIdPayload(payload)
  if (!id.ok) return id
  const { overwrite, owner } = payload as { overwrite?: unknown; owner?: unknown }
  if (owner !== undefined && owner !== null && (typeof owner !== 'string' || overwrite !== 'conflict')) {
    return { ok: false, message: 'owner must be a Skill ID, and only with the conflict intent' }
  }
  if (overwrite === undefined || overwrite === null) return id
  if (!isOverwriteIntent(overwrite)) return { ok: false, message: `overwrite must be one of ${OVERWRITE_INTENTS.join(', ')}` }
  return { ok: true, value: typeof owner === 'string' ? { id: id.value.id, overwrite, owner } : { id: id.value.id, overwrite } }
}

/** Longest Skill ID accepted for Remove record, which also matches hand-edited records. */
const MAX_RECORD_ID_LENGTH = 512

function parseUninstall(payload: unknown): Parsed<UninstallRequest> {
  const { recordOnly: asked } = typeof payload === 'object' && payload !== null ? payload as { recordOnly?: unknown } : {}
  // Remove record only deletes a Manifest entry, so it also accepts records that are not Installable
  // (hand-edited, or from another kind of Source); the Skill Manager never touches their folders.
  const id = asked === true ? stringField(payload, 'id') : parseSkillIdPayload(payload)
  if (!id.ok) return id
  const skillId = typeof id.value === 'string' ? id.value : id.value.id
  if (skillId === '' || skillId.length > MAX_RECORD_ID_LENGTH) return { ok: false, message: 'id must be a Skill ID' }
  const { confirmed, discardEdits, recordOnly } = payload as { confirmed?: unknown; discardEdits?: unknown; recordOnly?: unknown }
  const flag = (value: unknown): value is boolean | undefined => value === undefined || typeof value === 'boolean'
  if (!flag(confirmed) || !flag(discardEdits) || !flag(recordOnly)) return { ok: false, message: 'confirmed, discardEdits and recordOnly must be booleans' }
  return {
    ok: true,
    value: {
      id: skillId,
      ...confirmed === undefined ? {} : { confirmed },
      ...discardEdits === undefined ? {} : { discardEdits },
      ...recordOnly === undefined ? {} : { recordOnly },
    },
  }
}

function parseUpdate(payload: unknown): Parsed<UpdateRequest> {
  const parsed = parseUninstall(payload)
  if (!parsed.ok) return parsed
  if (parsed.value.recordOnly !== undefined) return { ok: false, message: 'recordOnly is not an update option' }
  return parsed
}

/** Largest Update all batch; far above any real skill directory, and never below what `updateAll` offers. */
const MAX_BATCH = 100_000

function parseUpdateAll(payload: unknown): Parsed<UpdateAllRequest> {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return { ok: false, message: 'payload must be an object' }
  const { confirmed, ids, discardEdits } = payload as { confirmed?: unknown; ids?: unknown; discardEdits?: unknown }
  if (confirmed !== undefined && typeof confirmed !== 'boolean') return { ok: false, message: 'confirmed must be a boolean' }
  const idList = (value: unknown): value is readonly string[] | undefined => value === undefined
    || (Array.isArray(value) && value.length <= MAX_BATCH && value.every(id => typeof id === 'string' && isInstallableSkillId(id)))
  if (!idList(ids) || !idList(discardEdits)) return { ok: false, message: 'ids and discardEdits must be lists of installable Skill IDs' }
  return { ok: true, value: { ...confirmed === undefined ? {} : { confirmed }, ...ids === undefined ? {} : { ids }, ...discardEdits === undefined ? {} : { discardEdits } } }
}

function parseSummary(payload: unknown): Parsed<{ readonly refresh?: boolean } | undefined> {
  if (payload === undefined || payload === null) return { ok: true, value: undefined }
  if (typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, message: 'payload must be an object' }
  const { refresh } = payload as { refresh?: unknown }
  if (refresh !== undefined && typeof refresh !== 'boolean') return { ok: false, message: 'refresh must be a boolean' }
  return { ok: true, value: refresh === undefined ? {} : { refresh } }
}

const METHODS: { readonly [M in RpcMethod]: MethodEntry<M> } = {
  info: { parse: noPayload, run: manager => manager.info() },
  search: { parse: parseSearch, run: (manager, { query }, signal) => manager.search(query, signal) },
  describe: { parse: parseSkillIdPayload, run: (manager, { id }, signal) => manager.describe(id, signal) },
  install: { parse: parseInstall, run: (manager, request, signal) => manager.install(request, signal) },
  managed: { parse: noPayload, run: manager => manager.managed() },
  list: { parse: noPayload, run: manager => manager.list() },
  uninstall: { parse: parseUninstall, run: (manager, request) => manager.uninstall(request) },
  // Not cancelled with the page: other callers may have joined the same check.
  checkUpdates: { parse: noPayload, run: manager => manager.checkUpdates() },
  update: { parse: parseUpdate, run: (manager, request, signal) => manager.update(request, signal) },
  updateAll: { parse: parseUpdateAll, run: (manager, request) => manager.updateAll(request) },
  summary: { parse: parseSummary, run: (manager, request) => manager.summary(request?.refresh === true) },
}

/** HTTP status for each Skill Manager refusal. */
const SKILL_MANAGER_ERROR_STATUS: { readonly [C in SkillManagerError['code']]: number } = {
  'reserved-folder': 409,
  'rollback-failed': 500,
  'not-managed': 404,
  'unsafe-folder': 409,
}

function isMethod(name: string): name is RpcMethod {
  return Object.hasOwn(METHODS, name)
}

function reply(status: number, result: RpcResult<unknown>): Response {
  return Response.json(result, { status })
}

function failure(status: number, code: RpcErrorCode, message: string, retryAfterMs?: number): Response {
  return reply(status, { ok: false, error: { code, message, ...retryAfterMs === undefined ? {} : { retryAfterMs } } })
}

async function handle(manager: SkillManager, request: Request): Promise<Response> {
  if (!isJsonMediaType(request.headers.get('content-type'))) {
    return failure(415, 'skill-manager/bad-request', 'content type must be application/json')
  }
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return failure(400, 'skill-manager/bad-request', 'body is not JSON')
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return failure(400, 'skill-manager/bad-request', 'body must be an object { method, payload }')
  }
  const { method, payload } = body as { method?: unknown; payload?: unknown }
  if (typeof method !== 'string') {
    return failure(400, 'skill-manager/bad-request', 'method must be a string')
  }
  if (!isMethod(method)) {
    return failure(400, 'skill-manager/unknown-method', `unknown method ${JSON.stringify(method)}`)
  }
  // Sound: the payload handed to `run` is the one this same entry's `parse` produced.
  const entry = METHODS[method] as unknown as MethodEntry<RpcMethod>
  const parsed = entry.parse(payload)
  if (!parsed.ok) {
    return failure(400, 'skill-manager/bad-request', `invalid payload for ${method}: ${parsed.message}`)
  }
  try {
    return reply(200, { ok: true, value: await entry.run(manager, parsed.value, request.signal) })
  } catch (error: unknown) {
    // The page cancelled the call (a newer keystroke, or it closed). Nobody reads
    // this answer; finishing quietly keeps routine cancellations out of DSH's warning log.
    if (request.signal.aborted) return failure(499, 'skill-manager/cancelled', 'request cancelled by the page')
    // skills.sh failures keep their typed kind, so the page can render each one.
    if (error instanceof SkillsShError) return failure(502, `skills-sh/${error.kind}`, error.message, error.retryAfterMs)
    if (error instanceof InvalidSnapshotError) return failure(502, 'skill-manager/invalid-snapshot', error.message)
    if (error instanceof SkillManagerError) return failure(SKILL_MANAGER_ERROR_STATUS[error.code], `skill-manager/${error.code}`, error.message)
    if (error instanceof ManifestError) return failure(500, 'skill-manager/manifest', error.message)
    return failure(500, 'skill-manager/internal', error instanceof Error ? error.message : String(error))
  }
}

/**
 * Build the route for one Skill Manager.
 * @param manager - the Skill Manager every method dispatches to.
 * @returns the exact owner-only route definition.
 */
export function createSkillManagerRoute(manager: SkillManager): ConnectionFetchRoute {
  return {
    path: ROUTE_PATH,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: request => handle(manager, request),
  }
}

/**
 * Register the route with DSH's exact Fetch-route registry (`ctx.connection.fetch`).
 * @param registry - the Host connection's Fetch registry.
 * @param manager - the Skill Manager every method dispatches to.
 * @returns the disposer removing the route.
 */
export function registerSkillManagerRoute(registry: HostConnectionFetch, manager: SkillManager): () => Promise<void> {
  return registry.register(createSkillManagerRoute(manager))
}
