/**
 * The number of available updates, shared by the Settings nav icon, the
 * Installed tab and the page. It reads the Host's in-memory results (`summary`),
 * which the silent background checks keep current; it never shows anything
 * by itself.
 */
import type { SkillManagerApi } from './api-client.ts'

/** How often an open Settings panel re-reads the count. */
export const BADGE_POLL_MS = 5 * 60 * 1000

/** Shared update count. */
export interface UpdateBadge {
  /** Latest known count of skills with an update available. */
  readonly count: () => number
  /** Subscribe to count changes; returns the unsubscribe. */
  readonly subscribe: (listener: () => void) => () => void
  /** Set the count from a result the caller already has. */
  readonly set: (count: number) => void
  /**
   * Re-read the count from the Host.
   * @param refresh - the page opened: let the Host start a check if its last one is stale.
   * @returns whether a check is running on the Host; undefined when the read failed.
   */
  readonly refresh: (refresh?: boolean) => Promise<boolean | undefined>
}

/**
 * Create the shared count for one Host.
 * @param api - the Host route.
 */
export function createUpdateBadge(api: SkillManagerApi): UpdateBadge {
  let count = 0
  const listeners = new Set<() => void>()
  const set = (next: number): void => {
    if (next === count) return
    count = next
    for (const listener of listeners) listener()
  }
  return {
    count: () => count,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set,
    async refresh(refresh = false) {
      try {
        const reply = await api.call('summary', refresh ? { refresh: true } : undefined)
        if (!reply.ok) return undefined
        set(reply.value.updates)
        return reply.value.checking
      } catch {
        // Silent: a badge never reports errors; the next read retries.
        return undefined
      }
    },
  }
}
