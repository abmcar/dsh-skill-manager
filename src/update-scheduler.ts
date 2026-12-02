/**
 * Silent background update checks on the Host: one about 10 s after the
 * plugin starts, then every 6 h, plus a refresh when the Settings page opens
 * and the last check is older than 1 h. Checks never overlap: a request while
 * one runs joins it. Failures are swallowed (the next tick retries); results
 * live in the Skill Manager, so nothing here ever reaches the user directly.
 */

/** Delay before the first check after start. */
export const STARTUP_DELAY_MS = 10_000
/** Interval between scheduled checks. */
export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000
/** Age after which opening the page triggers a check. */
export const STALE_AFTER_MS = 60 * 60 * 1000

/** Timer and time source, injectable so tests drive a fake clock. */
export interface SchedulerClock {
  now(): number
  setTimeout(run: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

/** The real clock. */
export const SYSTEM_CLOCK: SchedulerClock = {
  now: () => Date.now(),
  setTimeout: (run, ms) => {
    const handle = setTimeout(run, ms)
    // A pending check must never keep the Host process alive.
    handle.unref?.()
    return handle
  },
  clearTimeout: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/** Runs update checks on a schedule. */
export class UpdateScheduler {
  readonly #check: () => Promise<unknown>
  readonly #clock: SchedulerClock
  #timer: unknown
  #running: Promise<void> | undefined
  #lastCheckedAt: number | null = null

  /**
   * @param check - one full update check; may reject.
   * @param clock - timers and time.
   * @param lastChecked - when the last check by anyone completed (ms since epoch), when the
   *   caller also runs checks outside this scheduler; defaults to this scheduler's own record.
   */
  constructor(check: () => Promise<unknown>, clock: SchedulerClock = SYSTEM_CLOCK, lastChecked?: () => number | null) {
    this.#check = check
    this.#clock = clock
    this.#lastChecked = lastChecked
  }

  readonly #lastChecked: (() => number | null) | undefined

  /** Time of the last successful check, or null before the first. */
  get lastCheckedAt(): number | null {
    return this.#lastChecked?.() ?? this.#lastCheckedAt
  }

  /** Whether a check is running now. */
  get checking(): boolean {
    return this.#running !== undefined
  }

  /** Schedule the startup check and the interval after it. */
  start(): void {
    this.stop()
    this.#schedule(STARTUP_DELAY_MS)
  }

  /** Cancel every pending timer. A running check finishes on its own. */
  stop(): void {
    if (this.#timer !== undefined) this.#clock.clearTimeout(this.#timer)
    this.#timer = undefined
  }

  #schedule(ms: number): void {
    this.#timer = this.#clock.setTimeout(() => {
      this.#timer = undefined
      void this.checkNow()
      this.#schedule(CHECK_INTERVAL_MS)
    }, ms)
  }

  /**
   * Run a check now, or join the one already running.
   * @returns settles when that check ends; never rejects.
   */
  checkNow(): Promise<void> {
    this.#running ??= (async () => {
      try {
        await this.#check()
        this.#lastCheckedAt = this.#clock.now()
      } catch {
        // Silent: the next scheduled check retries.
      } finally {
        this.#running = undefined
      }
    })()
    return this.#running
  }

  /**
   * Check if the last successful check is older than {@link STALE_AFTER_MS} (or there was none).
   * @returns settles when any check this started (or joined) ends.
   */
  refreshIfStale(): Promise<void> {
    if (this.#running !== undefined) return this.#running
    const last = this.lastCheckedAt
    if (last !== null && this.#clock.now() - last < STALE_AFTER_MS) return Promise.resolve()
    return this.checkNow()
  }
}
