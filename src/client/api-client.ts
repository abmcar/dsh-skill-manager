/** Browser caller for the plugin's Host route (ADR-0002). */
import { ROUTE_PATH, isInstallResult, isJsonMediaType, isManagedList, isManagedSkillList, isRpcResult, isSearchResponse, isSkillDescription, isSkillManagerInfo, isUninstallResult, isUpdateAllResult, isUpdateCheckResult, isUpdateResult, isUpdateSummary, type RpcMethod, type RpcMethods, type RpcRequest, type RpcResult } from '../protocol.ts'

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

/** Per-method checks of a success value, so a malformed answer fails here rather than in the page. */
const RESPONSE_GUARDS: { readonly [M in RpcMethod]: (value: unknown) => value is RpcMethods[M]['response'] } = {
  info: isSkillManagerInfo,
  search: isSearchResponse,
  describe: isSkillDescription,
  install: isInstallResult,
  managed: isManagedList,
  list: isManagedSkillList,
  uninstall: isUninstallResult,
  checkUpdates: isUpdateCheckResult,
  update: isUpdateResult,
  updateAll: isUpdateAllResult,
  summary: isUpdateSummary,
}

/** The route as the page requests it: document-relative, so a mounted Host still resolves it. */
const ROUTE = ROUTE_PATH.slice(1)

/** Fetch-shaped carrier a DSH shell installs when the Host runs in another execution context. */
type PageTransportFetch = (input: string | URL, init: RequestInit) => Promise<Response>

/** Page global carrying the shell transport (rc5 webworker-runtime `connectWorkerHost`); absent on a served page. */
interface PageTransportGlobal {
  __DSH_TRANSPORT__?: { fetch?: PageTransportFetch }
}

/**
 * Default transport, chosen per call: the shell-supplied DSH carrier when the
 * page's Host runs in a worker (where `globalThis.fetch` reaches the static page
 * server, not the Host), otherwise the browser's `fetch`.
 */
const pageTransport: PageTransportFetch = (input, init) => {
  const carrier = (globalThis as PageTransportGlobal).__DSH_TRANSPORT__?.fetch
  return carrier === undefined ? globalThis.fetch(input, init) : carrier(input, init)
}

/**
 * Create the caller. On a served page the browser cookie authenticates it as the owner.
 * @param send - transport; defaults to the DSH page transport.
 * @returns the typed face.
 */
export function createSkillManagerApi(send: PageTransportFetch = pageTransport): SkillManagerApi {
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
      // An abort while reading the body must surface as the AbortError, not as a malformed answer.
      signal?.throwIfAborted()
      if (!isRpcResult(body)) {
        throw new Error(`Skill Manager request failed: HTTP ${response.status}`)
      }
      if (body.ok && !RESPONSE_GUARDS[method](body.value)) {
        throw new Error(`Skill Manager request failed: malformed ${method} result`)
      }
      return body as RpcResult<RpcMethods[typeof method]['response']>
    },
  }
}
