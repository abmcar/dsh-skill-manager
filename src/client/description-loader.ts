/**
 * Loads skill descriptions for the rows the viewer can see, and keeps them.
 *
 * - Only rows named by the latest {@link DescriptionLoader.show} are requested;
 *   queued rows that scroll away are dropped before they start.
 * - At most `concurrency` requests run at once.
 * - Rows that leave the screen are dropped: queued ones before they start,
 *   running ones by aborting their request, so they never hold a slot.
 * - When skills.sh rate-limits one request, no new request starts until the
 *   cooldown ends (its full `Retry-After`, or a default). The limited row goes
 *   back to the front of the queue a few times before it is shown as failed;
 *   a cooldown over 2 minutes fails it at once.
 * - Loaded descriptions are kept for the loader's life. Failures say why;
 *   a missing page is final, the others can be retried.
 */
import type { RpcError, RpcErrorCode, SkillDescription } from '../protocol.ts'
import type { SkillManagerApi } from './api-client.ts'

/** Why a description could not be loaded. */
export type DescriptionFailure = 'not-found' | 'rate-limited' | 'network' | 'bad-response' | 'other'

/** One row's description. A row the loader has not been asked about has no state. */
export type DescriptionState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly value: SkillDescription }
  | { readonly status: 'failed'; readonly reason: DescriptionFailure; readonly message: string }

/** Whether a failure can be retried: a missing page stays missing. */
export const isRetryable = (reason: DescriptionFailure): boolean => reason !== 'not-found'

/** Requests running at once. */
const CONCURRENCY = 4

/** Cooldown when skills.sh rate-limits without saying how long. */
const DEFAULT_COOLDOWN_MS = 10_000

/** Longest cooldown after which a rate-limited row is queued again on its own; a longer one fails the row. */
const MAX_AUTO_RETRY_COOLDOWN_MS = 120_000

/** Longest delay a browser timer accepts. */
const MAX_TIMER_MS = 2_147_483_647

/** Times a rate-limited row is queued again on its own before it shows as failed. */
const RATE_LIMIT_RETRIES = 2

/** The loader's face, shaped for `useSyncExternalStore`. */
export interface DescriptionLoader {
  /** Call `listener` after every change. @returns the unsubscriber. */
  subscribe(listener: () => void): () => void
  /** @returns every known row's state; a new map after each change. */
  snapshot(): ReadonlyMap<string, DescriptionState>
  /**
   * Name the rows on screen: drop queued and running work for rows no longer shown, and load
   * those not known yet. With `defer` (while a scroll is under way) nothing new starts.
   */
  show(ids: readonly string[], options?: { readonly defer?: boolean }): void
  /** Load a failed row again, when it is on screen. */
  retry(id: string): void
  /** Queue again every retryable failure on screen, for a fresh result list. */
  retryFailures(): void
  /** Cancel queued and running requests; loaded descriptions and the cooldown stay, and the loader stays usable. */
  stop(): void
}

const FAILURES: Partial<Record<RpcErrorCode, DescriptionFailure>> = {
  'skills-sh/not-found': 'not-found',
  'skills-sh/rate-limited': 'rate-limited',
  'skills-sh/network': 'network',
  'skills-sh/bad-response': 'bad-response',
}

/**
 * Create a loader over the Host's `describe` method.
 * @param api - the Host route.
 */
export function createDescriptionLoader(api: SkillManagerApi): DescriptionLoader {
  const states = new Map<string, DescriptionState>()
  let snapshot: ReadonlyMap<string, DescriptionState> = new Map()
  const listeners = new Set<() => void>()
  let visible = new Set<string>()
  let queue: string[] = []
  /** While a scroll is under way, no new request starts. */
  let deferred = false
  /** Requests under way, each cancellable on its own. */
  const running = new Map<string, AbortController>()
  const limitedTimes = new Map<string, number>()
  let cooldownUntil = 0
  let wakeTimer: ReturnType<typeof setTimeout> | undefined

  const emit = (): void => {
    snapshot = new Map(states)
    for (const listener of listeners) listener()
  }

  const enqueue = (id: string, front = false): void => {
    states.set(id, { status: 'loading' })
    if (front) queue.unshift(id)
    else queue.push(id)
  }

  /** Forget a row that is no longer wanted, cancelling its request; it loads afresh when it comes back. */
  const drop = (id: string): void => {
    running.get(id)?.abort()
    running.delete(id)
    states.delete(id)
    limitedTimes.delete(id)
  }

  function fail(id: string, error: RpcError): void {
    const reason = FAILURES[error.code] ?? 'other'
    if (reason === 'rate-limited') {
      const wait = typeof error.retryAfterMs === 'number' && error.retryAfterMs >= 0 ? error.retryAfterMs : DEFAULT_COOLDOWN_MS
      // The whole wait is honoured, however long; only the automatic retry has a limit.
      cooldownUntil = Math.max(cooldownUntil, Date.now() + wait)
      const times = (limitedTimes.get(id) ?? 0) + 1
      limitedTimes.set(id, times)
      if (times <= RATE_LIMIT_RETRIES && wait <= MAX_AUTO_RETRY_COOLDOWN_MS && visible.has(id)) {
        enqueue(id, true)
        return
      }
    }
    limitedTimes.delete(id)
    states.set(id, { status: 'failed', reason, message: error.message })
  }

  function start(id: string): void {
    const controller = new AbortController()
    running.set(id, controller)
    const { signal } = controller
    // Give the slot back before a failure can queue the row again, so the retry gets a slot of its own.
    const release = (): void => { if (running.get(id) === controller) running.delete(id) }
    api.call('describe', { id }, signal).then(
      (reply) => {
        if (signal.aborted) return
        release()
        if (reply.ok) {
          limitedTimes.delete(id)
          states.set(id, { status: 'ready', value: reply.value })
        } else {
          fail(id, reply.error)
        }
      },
      (error: unknown) => {
        if (signal.aborted) return
        release()
        fail(id, { code: 'skill-manager/internal', message: error instanceof Error ? error.message : String(error) })
      },
    ).finally(() => {
      // A cancelled request already gave up its slot and its row.
      if (signal.aborted) return
      emit()
      pump()
    })
  }

  function pump(): void {
    const wait = cooldownUntil - Date.now()
    if (wait > 0) {
      if (wakeTimer === undefined && queue.length > 0) {
        // Timers overflow past 2^31-1 ms; a longer wait wakes up early and sleeps again.
        wakeTimer = setTimeout(() => {
          wakeTimer = undefined
          pump()
        }, Math.min(wait, MAX_TIMER_MS))
      }
      return
    }
    if (deferred) return
    while (running.size < CONCURRENCY && queue.length > 0) {
      const id = queue.shift()!
      if (visible.has(id)) start(id)
      else states.delete(id)
    }
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    snapshot: () => snapshot,
    show(ids, options) {
      visible = new Set(ids)
      deferred = options?.defer === true
      // Rows that left the screen give up their place in the queue and their running request.
      queue = queue.filter(id => visible.has(id) || (drop(id), false))
      for (const id of [...running.keys()]) if (!visible.has(id)) drop(id)
      if (!deferred) for (const id of ids) if (!states.has(id)) enqueue(id)
      emit()
      pump()
    },
    retry(id) {
      const state = states.get(id)
      if (state?.status !== 'failed' || !isRetryable(state.reason) || !visible.has(id)) return
      enqueue(id)
      emit()
      pump()
    },
    retryFailures() {
      let changed = false
      for (const [id, state] of states) {
        if (state.status !== 'failed' || !isRetryable(state.reason)) continue
        changed = true
        if (visible.has(id)) enqueue(id)
        else states.delete(id)
      }
      if (!changed) return
      emit()
      pump()
    },
    stop() {
      for (const id of [...queue, ...running.keys()]) drop(id)
      queue = []
      clearTimeout(wakeTimer)
      wakeTimer = undefined
      emit()
    },
  }
}
