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
