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

/**
 * Facts about the Skill Manager returned by the `info` method: the DSH skill
 * directory, or why the plugin cannot tell which directory DSH scans.
 */
export type SkillManagerInfo =
  | {
    readonly status: 'ok'
    /** Absolute DSH skill directory: the scanned DSH home plus `/skills`. */
    readonly skillDir: string
  }
  | {
    readonly status: 'unsupported'
    /**
     * `conflicting-dsh-homes`: skill providers scan different DSH homes, so no single DSH skill directory exists.
     * `unresolvable-dsh-home`: a provider's `dshHome` is an expression the plugin cannot evaluate.
     */
    readonly reason: 'conflicting-dsh-homes' | 'unresolvable-dsh-home'
    /** The distinct directories the plugin could resolve, sorted. */
    readonly skillDirs: readonly string[]
  }

/**
 * Whether a value has the shape of {@link SkillManagerInfo}.
 * @param value - an untrusted `info` result value.
 * @returns true when every field the page reads is present and typed.
 */
export function isSkillManagerInfo(value: unknown): value is SkillManagerInfo {
  if (typeof value !== 'object' || value === null) return false
  const info = value as { status?: unknown; skillDir?: unknown; reason?: unknown; skillDirs?: unknown }
  if (info.status === 'ok') return typeof info.skillDir === 'string'
  return info.status === 'unsupported'
    && (info.reason === 'conflicting-dsh-homes' || info.reason === 'unresolvable-dsh-home')
    && Array.isArray(info.skillDirs)
    && info.skillDirs.every(dir => typeof dir === 'string')
}

/** Every method: its request payload and its success value. */
export interface RpcMethods {
  info: { readonly request: undefined; readonly response: SkillManagerInfo }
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

/** Error codes a failed result carries. */
export type RpcErrorCode =
  | 'skill-manager/bad-request'
  | 'skill-manager/unknown-method'
  | 'skill-manager/internal'

/** Failure carried by a result. */
export interface RpcError {
  readonly code: RpcErrorCode
  readonly message: string
}

/** Response body of {@link ROUTE_PATH}. */
export type RpcResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: RpcError }
