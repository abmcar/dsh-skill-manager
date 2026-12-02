/**
 * The one network client every skills.sh call goes through (ADR-0001).
 *
 * - Each attempt has a timeout.
 * - Network errors, timeouts, 5xx and 429 are retried with exponential
 *   backoff (with jitter); a 429's `Retry-After` replaces the backoff.
 * - Retries alternate between `skills.sh` and `www.skills.sh`, or go only to
 *   the user's mirror when one is configured.
 * - Every failure surfaces as a {@link SkillsShError} with a small typed kind.
 *   A caller abort is rethrown as is and never retried.
 */

/**
 * The official skills.sh hosts, in the order they are tried. `www` comes first
 * because skill pages on the bare host redirect there.
 */
export const OFFICIAL_BASE_URLS: readonly string[] = ['https://www.skills.sh', 'https://skills.sh']

/** Redirect hops followed within the allowed hosts before giving up. */
const MAX_REDIRECTS = 4

/** Typed outcome of a failed skills.sh call, rendered by the UI. */
export type SkillsShErrorKind = 'network' | 'rate-limited' | 'not-found' | 'bad-response'

/** A skills.sh call that failed after all retries. */
export class SkillsShError extends Error {
  override readonly name = 'SkillsShError'

  constructor(
    readonly kind: SkillsShErrorKind,
    message: string,
    /** How long skills.sh asked to wait, when it rate-limited the call. */
    readonly retryAfterMs?: number,
  ) {
    super(message)
  }
}

/** Fetch-shaped function, so tests can stand in a fake skills.sh. */
export type FetchLike = (input: string, init: RequestInit) => Promise<Response>

/** Construction options for {@link createSkillsShClient}. All are optional. */
export interface SkillsShClientOptions {
  /** Transport; defaults to the global `fetch`. */
  readonly fetch?: FetchLike
  /** Mirror or proxy base URL; when set (non-blank), it replaces the official hosts. */
  readonly mirrorUrl?: string | undefined
  /** Per-attempt timeout. Default 10 s. */
  readonly timeoutMs?: number
  /** Attempts in total, including the first. Default 3. */
  readonly maxAttempts?: number
  /** First backoff delay; doubled on each retry. Default 300 ms. */
  readonly baseDelayMs?: number
  /** Backoff ceiling. Default 5 s. */
  readonly maxDelayMs?: number
  /** A `Retry-After` longer than this fails at once as rate-limited. Default 30 s. */
  readonly maxRetryAfterMs?: number
  /** Waits between attempts; must reject when the signal aborts. */
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  /** Jitter source in [0, 1). */
  readonly random?: () => number
  /** Largest response body read, in bytes. Default 2 MiB. */
  readonly maxBodyBytes?: number
  /** Clock, for HTTP-date `Retry-After` values. */
  readonly now?: () => number
}

/** The client's face. Paths are absolute (`/api/...`) and relative to the base URL. */
export interface SkillsShClient {
  /** @returns the parsed JSON body of a 2xx response. */
  getJson(path: string, signal?: AbortSignal): Promise<unknown>
  /** @returns the text body of a 2xx HTML page; a response declared as another media type is a bad response. */
  getHtml(path: string, signal?: AbortSignal): Promise<string>
}

/**
 * Validate and normalize a mirror base URL.
 * @param raw - the configured value.
 * @returns the base URL without a trailing slash, or undefined when blank.
 */
export function normalizeMirrorUrl(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim() ?? ''
  if (trimmed === '') return undefined
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    throw new Error(`skills.sh mirror URL is not a valid URL: ${JSON.stringify(trimmed)}`)
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('skills.sh mirror URL must use http or https')
  }
  // `href` keeps an empty `?` or `#`, which `search` and `hash` hide.
  if (url.username !== '' || url.password !== '' || /[?#]/.test(trimmed)) {
    throw new Error('skills.sh mirror URL must not carry credentials, a query or a fragment')
  }
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '')
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason as Error)
      return
    }
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(signal?.reason as Error)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Parse a `Retry-After` header.
 * @returns the wait in milliseconds, or undefined when absent or unreadable.
 */
function parseRetryAfter(header: string | null, now: number): number | undefined {
  if (header === null || header.trim() === '') return undefined
  const value = header.trim()
  if (/^\d+$/.test(value)) return Number(value) * 1000
  const date = Date.parse(value)
  return Number.isNaN(date) ? undefined : Math.max(0, date - now)
}

/**
 * Read a body as UTF-8 text, stopping at a byte limit.
 * @returns the text, or undefined when the body is larger than the limit (the stream is cancelled).
 */
async function readBounded(response: Response, limit: number): Promise<string | undefined> {
  if (response.body === null) return ''
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > limit) {
    await response.body.cancel().catch(() => {})
    return undefined
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let size = 0
  let text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    size += value.byteLength
    if (size > limit) {
      await reader.cancel().catch(() => {})
      return undefined
    }
    text += decoder.decode(value, { stream: true })
  }
}

/** Outcome of one attempt: a body, or a failure that may be retried. */
type Attempt =
  | { readonly ok: true; readonly body: string; readonly contentType: string | null }
  | { readonly ok: false; readonly retry: boolean; readonly error: SkillsShError; readonly retryAfterMs?: number }

/**
 * Create the client.
 * @param options - transport, mirror and retry tuning.
 * @returns the client.
 */
export function createSkillsShClient(options: SkillsShClientOptions = {}): SkillsShClient {
  const send: FetchLike = options.fetch ?? ((input, init) => globalThis.fetch(input, init))
  const mirror = normalizeMirrorUrl(options.mirrorUrl)
  const bases = mirror === undefined ? OFFICIAL_BASE_URLS : [mirror]
  const timeoutMs = options.timeoutMs ?? 10_000
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3)
  const baseDelayMs = options.baseDelayMs ?? 300
  const maxDelayMs = options.maxDelayMs ?? 5_000
  const maxRetryAfterMs = options.maxRetryAfterMs ?? 30_000
  const sleep = options.sleep ?? defaultSleep
  const random = options.random ?? Math.random
  const now = options.now ?? Date.now
  const maxBodyBytes = options.maxBodyBytes ?? 2 * 1024 * 1024

  const allowedOrigins = new Set(bases.map(base => new URL(base).origin))

  /**
   * Fetch, following redirects only within the allowed hosts (skills.sh pages
   * redirect to www.skills.sh).
   * @returns the final response, or undefined when a redirect leaves the allowed hosts or loops.
   */
  async function follow(url: string, signal: AbortSignal): Promise<Response | undefined> {
    let current = url
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const response = await send(current, { method: 'GET', signal, redirect: 'manual' })
      const location = response.headers.get('location')
      if (response.status < 300 || response.status >= 400 || location === null) return response
      await response.body?.cancel().catch(() => {})
      const next = new URL(location, current)
      if (!allowedOrigins.has(next.origin)) return undefined
      current = next.href
    }
    return undefined
  }

  async function attempt(url: string, signal: AbortSignal | undefined): Promise<Attempt> {
    const timeout = new AbortController()
    const timer = setTimeout(() => timeout.abort(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs)
    const combined = signal === undefined ? timeout.signal : AbortSignal.any([signal, timeout.signal])
    try {
      const response = await follow(url, combined)
      if (response === undefined) {
        return { ok: false, retry: false, error: new SkillsShError('bad-response', 'skills.sh redirected outside skills.sh') }
      }
      const { status } = response
      if (status >= 200 && status < 300) {
        const body = await readBounded(response, maxBodyBytes)
        if (body === undefined) {
          return { ok: false, retry: false, error: new SkillsShError('bad-response', `skills.sh answered with more than ${maxBodyBytes} bytes`) }
        }
        return { ok: true, body, contentType: response.headers.get('content-type') }
      }
      // Release the connection; the body of a failure is not needed.
      await response.body?.cancel().catch(() => {})
      if (status === 429) {
        const retryAfterMs = parseRetryAfter(response.headers.get('retry-after'), now())
        const error = new SkillsShError('rate-limited', 'skills.sh is rate-limiting requests', retryAfterMs)
        return { ok: false, retry: true, error, ...retryAfterMs === undefined ? {} : { retryAfterMs } }
      }
      if (status === 404) return { ok: false, retry: false, error: new SkillsShError('not-found', 'skills.sh has no such resource') }
      if (status >= 500) {
        // A 503 may say when to come back; the same cap as for 429 applies.
        const retryAfterMs = parseRetryAfter(response.headers.get('retry-after'), now())
        const error = new SkillsShError('network', `skills.sh answered HTTP ${status}`, retryAfterMs)
        return { ok: false, retry: true, error, ...retryAfterMs === undefined ? {} : { retryAfterMs } }
      }
      return { ok: false, retry: false, error: new SkillsShError('bad-response', `skills.sh answered HTTP ${status}`) }
    } catch (error: unknown) {
      if (signal?.aborted) throw signal.reason
      const reason = error instanceof Error ? error.message : String(error)
      return { ok: false, retry: true, error: new SkillsShError('network', `could not reach skills.sh: ${reason}`) }
    } finally {
      clearTimeout(timer)
    }
  }

  async function get(path: string, signal: AbortSignal | undefined): Promise<{ body: string; contentType: string | null }> {
    if (!path.startsWith('/') || path.startsWith('//')) {
      throw new Error(`skills.sh path must be absolute: ${JSON.stringify(path)}`)
    }
    let last: SkillsShError | undefined
    for (let index = 0; index < maxAttempts; index++) {
      if (index > 0 && last !== undefined) {
        // Retry-After replaces the backoff; the attempt loop already checked the cap.
        const backoff = Math.min(maxDelayMs, baseDelayMs * 2 ** (index - 1) * (0.5 + random()))
        await sleep(last.retryAfterMs ?? Math.round(backoff), signal)
      }
      const result = await attempt(`${bases[index % bases.length]}${path}`, signal)
      if (result.ok) return result
      last = result.error
      if (!result.retry) throw result.error
      if (result.retryAfterMs !== undefined && result.retryAfterMs > maxRetryAfterMs) throw result.error
    }
    throw last ?? new SkillsShError('network', 'skills.sh request failed')
  }

  return {
    async getHtml(path, signal) {
      const { body, contentType } = await get(path, signal)
      const media = contentType?.split(';', 1)[0]?.trim().toLowerCase()
      if (media !== undefined && media !== '' && media !== 'text/html') {
        throw new SkillsShError('bad-response', `skills.sh answered a page request with ${media}`)
      }
      return body
    },
    async getJson(path, signal) {
      const { body } = await get(path, signal)
      try {
        return JSON.parse(body) as unknown
      } catch {
        throw new SkillsShError('bad-response', 'skills.sh answered with something that is not JSON')
      }
    },
  }
}
