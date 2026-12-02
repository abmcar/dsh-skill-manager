/**
 * The plugin's Host route: an exact POST route on DSH's shared `/api` channel
 * (ADR-0002). DSH admits only owner peers to exact `/api` routes; this module
 * validates the request envelope and dispatches it thinly onto the
 * {@link SkillManager}. No business logic lives here.
 */
import type { ConnectionFetchRoute, HostConnectionFetch } from '@deepseek-ai/dsh-client-connection'
import { ROUTE_PATH, type RpcErrorCode, type RpcMethod, type RpcMethods, type RpcResult } from './protocol.ts'
import type { SkillManager } from './skill-manager.ts'

export { ROUTE_PATH } from './protocol.ts'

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

const METHODS: { readonly [M in RpcMethod]: MethodEntry<M> } = {
  info: { parse: noPayload, run: manager => manager.info() },
}

function isMethod(name: string): name is RpcMethod {
  return Object.hasOwn(METHODS, name)
}

function reply(status: number, result: RpcResult<unknown>): Response {
  return Response.json(result, { status })
}

function failure(status: number, code: RpcErrorCode, message: string): Response {
  return reply(status, { ok: false, error: { code, message } })
}

async function handle(manager: SkillManager, request: Request): Promise<Response> {
  const mediaType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if (mediaType !== 'application/json') {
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
  const entry: MethodEntry<RpcMethod> = METHODS[method]
  const parsed = entry.parse(payload)
  if (!parsed.ok) {
    return failure(400, 'skill-manager/bad-request', `invalid payload for ${method}: ${parsed.message}`)
  }
  try {
    return reply(200, { ok: true, value: await entry.run(manager, parsed.value, request.signal) })
  } catch (error: unknown) {
    if (request.signal.aborted) throw error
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
