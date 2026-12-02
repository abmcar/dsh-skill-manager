/** Browser caller for the plugin's RPC channel. */
import type { ClientConnectionRpc, ConnectionRpcResult } from '@deepseek-ai/dsh-client-connection/client'
import { RPC_CHANNEL, type RpcMethod, type RpcMethods } from '../protocol.ts'

/** Typed face of the plugin channel the Settings page talks to. */
export interface SkillManagerRpc {
  call<M extends RpcMethod>(
    method: M,
    payload: RpcMethods[M]['request'],
    signal?: AbortSignal,
  ): Promise<ConnectionRpcResult<RpcMethods[M]['response']>>
}

/**
 * Bind the generic Connection RPC caller to this plugin's channel.
 * @param rpc - `ctx.connection.rpc` of the browser client.
 * @returns the typed channel face.
 */
export function createSkillManagerRpc(rpc: ClientConnectionRpc): SkillManagerRpc {
  return {
    call: (method, payload, signal) =>
      rpc.call(RPC_CHANNEL, method, payload, signal) as Promise<ConnectionRpcResult<never>>,
  }
}
