/**
 * Wire contract shared by the Host and the browser halves. Browser-safe: it
 * holds only constants and types, so the client bundle can inline it.
 */

/** Connection RPC channel owned by this plugin (one channel for the whole plugin). */
export const RPC_CHANNEL = '/skill-manager'

/** Facts about the Skill Manager returned by the `info` method. */
export interface SkillManagerInfo {
  /** Absolute path of the DSH skill directory (`$DSH_HOME` or `~/.dsh`, plus `/skills`). */
  readonly skillDir: string
}

/** Every RPC method: its request payload and its success value. */
export interface RpcMethods {
  info: { readonly request: undefined; readonly response: SkillManagerInfo }
}

/** Name of one RPC method. */
export type RpcMethod = keyof RpcMethods

/** Error codes the RPC handler returns in a failed result. */
export type RpcErrorCode =
  | 'skill-manager/forbidden'
  | 'skill-manager/unknown-method'
  | 'skill-manager/internal'
