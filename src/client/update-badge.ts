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
  /** When the Host's last check completed, as last read; changes when a new check lands. */
  readonly lastCheckedAt: () => string | null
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
  let lastCheckedAt: string | null = null
  // Bumped by every write, so a reply to an older read never overwrites a newer value.
  let version = 0
  const listeners = new Set<() => void>()
  const notify = (): void => {
    for (const listener of listeners) listener()
  }
  const set = (next: number): void => {
    version++
    if (next === count) return
    count = next
    notify()
  }
  return {
    count: () => count,
    lastCheckedAt: () => lastCheckedAt,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set,
    async refresh(refresh = false) {
      const started = version
      try {
        const reply = await api.call('summary', refresh ? { refresh: true } : undefined)
        if (!reply.ok) return undefined
        if (version === started) set(reply.value.updates)
        if (reply.value.lastCheckedAt !== lastCheckedAt) {
          lastCheckedAt = reply.value.lastCheckedAt
          notify()
        }
        return reply.value.checking
      } catch {
        // Silent: a badge never reports errors; the next read retries.
        return undefined
      }
    },
  }
}
