/**
 * Connection RPC handler for the plugin channel: an owner check and a thin
 * dispatch onto the {@link SkillManager}. No business logic lives here.
 */
import type { ConnectionRpcHandler, ConnectionRpcHandlerResult } from '@deepseek-ai/dsh-client-connection'
import type { RpcErrorCode, RpcMethod, RpcMethods } from './protocol.ts'
import type { SkillManager } from './skill-manager.ts'

type MethodTable = {
  readonly [M in RpcMethod]: (manager: SkillManager, payload: unknown, signal: AbortSignal) =>
    Promise<RpcMethods[M]['response']> | RpcMethods[M]['response']
}

const METHODS: MethodTable = {
  info: manager => manager.info(),
}

function failure(code: RpcErrorCode, message: string): ConnectionRpcHandlerResult {
  return { ok: false, error: { code, message, details: {} } }
}

function isMethod(endpoint: string): endpoint is RpcMethod {
  return Object.hasOwn(METHODS, endpoint)
}

/**
 * Build the handler registered on the plugin's RPC channel.
 * @param manager - the Skill Manager every method dispatches to.
 * @returns a handler that rejects non-owner peers before dispatching.
 */
export function createRpcHandler(manager: SkillManager): ConnectionRpcHandler {
  return async (endpoint, payload, signal, peer) => {
    // Other plugins (for example liveshare viewers) can admit non-owner principals.
    // oxlint-disable-next-line typescript/no-unnecessary-condition
    if (peer.principal.kind !== 'owner') {
      return failure('skill-manager/forbidden', 'Skill Manager requests require owner access.')
    }
    if (!isMethod(endpoint)) {
      return failure('skill-manager/unknown-method', `Unknown Skill Manager method ${JSON.stringify(endpoint)}.`)
    }
    try {
      signal.throwIfAborted()
      return { ok: true, value: await METHODS[endpoint](manager, payload, signal) }
    } catch (error: unknown) {
      if (signal.aborted) throw error
      return failure('skill-manager/internal', error instanceof Error ? error.message : String(error))
    }
  }
}
