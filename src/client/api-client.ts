/** Browser caller for the plugin's Host route (ADR-0002). */
import { ROUTE_PATH, isJsonMediaType, isRpcResult, type RpcMethod, type RpcMethods, type RpcRequest, type RpcResult } from '../protocol.ts'

/** Typed face of the Host route the Settings page talks to. */
export interface SkillManagerApi {
  /**
   * Call one method.
   * @returns the Host's result; a refused or failed request that the route never answered throws.
   */
  call<M extends RpcMethod>(
    method: M,
    payload: RpcMethods[M]['request'],
    signal?: AbortSignal,
  ): Promise<RpcResult<RpcMethods[M]['response']>>
}

/** The route as the page requests it: document-relative, so a mounted Host still resolves it. */
const ROUTE = ROUTE_PATH.slice(1)

/**
 * Create the caller. The page's cookie authenticates it as the owner.
 * @param send - transport; defaults to the page's `fetch`.
 * @returns the typed face.
 */
export function createSkillManagerApi(send: typeof fetch = (input, init) => globalThis.fetch(input, init)): SkillManagerApi {
  return {
    async call(method, payload, signal) {
      const envelope: RpcRequest = payload === undefined ? { method } : { method, payload }
      const response = await send(ROUTE, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(envelope),
        ...signal === undefined ? {} : { signal },
      })
      // A refusal by DSH (401/403), an unmatched route, or a proxy error is not a Skill Manager result.
      const body: unknown = isJsonMediaType(response.headers.get('content-type'))
        ? await response.json().catch(() => undefined)
        : undefined
      if (!isRpcResult(body)) {
        throw new Error(`Skill Manager request failed: HTTP ${response.status}`)
      }
      return body as RpcResult<RpcMethods[typeof method]['response']>
    },
  }
}
