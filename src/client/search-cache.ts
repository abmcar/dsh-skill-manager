/** Search answers kept per keyword for 5 minutes, so deleting characters or repeating a search is instant. */
import type { SearchResponse } from '../protocol.ts'
import type { SkillManagerApi } from './api-client.ts'

/** How long an answer stays fresh. */
const TTL_MS = 5 * 60_000

/** Answers kept; the oldest go first. */
const MAX_ENTRIES = 50

/** Search answers kept per keyword. */
export interface SearchCache {
  /** @returns the answer for exactly this (trimmed) keyword, while it is fresh. */
  get(query: string): SearchResponse | undefined
  /** Keep an answer for its keyword, replacing any older one. */
  set(query: string, response: SearchResponse): void
}

/** Options of {@link createSearchCache}. */
export interface SearchCacheOptions {
  /** Clock, so tests can age the answers. */
  readonly now?: () => number
}

/**
 * Create a per-keyword cache of search answers.
 * @param options - clock.
 */
export function createSearchCache({ now = Date.now }: SearchCacheOptions = {}): SearchCache {
  const entries = new Map<string, { readonly at: number; readonly response: SearchResponse }>()
  return {
    get(query) {
      const entry = entries.get(query)
      if (entry === undefined) return undefined
      if (now() - entry.at < TTL_MS) return entry.response
      entries.delete(query)
      return undefined
    },
    set(query, response) {
      entries.delete(query)
      entries.set(query, { at: now(), response })
      for (const oldest of entries.keys()) {
        if (entries.size <= MAX_ENTRIES) break
        entries.delete(oldest)
      }
    },
  }
}

const sharedCaches = new WeakMap<SkillManagerApi, SearchCache>()
/**
 * The cache of one Host API, so reopening the Settings page keeps recent answers.
 * @param api - the Host route the answers came from.
 */
export function sharedSearchCache(api: SkillManagerApi): SearchCache {
  let cache = sharedCaches.get(api)
  if (cache === undefined) {
    cache = createSearchCache()
    sharedCaches.set(api, cache)
  }
  return cache
}
