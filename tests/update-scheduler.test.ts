import { describe, expect, it } from 'vitest'
import { CHECK_INTERVAL_MS, STALE_AFTER_MS, STARTUP_DELAY_MS, UpdateScheduler, type SchedulerClock } from '../src/update-scheduler.ts'

/** A fake clock: timers fire only when the test advances time. */
function fakeClock(): SchedulerClock & { advance: (ms: number) => Promise<void>; pending: () => number } {
  let time = 0
  let nextId = 1
  const timers = new Map<number, { at: number; run: () => void }>()
  return {
    now: () => time,
    setTimeout: (run, ms) => {
      const id = nextId++
      timers.set(id, { at: time + ms, run })
      return id
    },
    clearTimeout: (id) => { timers.delete(id as number) },
    pending: () => timers.size,
    async advance(ms) {
      const end = time + ms
      for (;;) {
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
        if (due === undefined) break
        timers.delete(due[0])
        time = due[1].at
        due[1].run()
        // Let the check's promise chain settle before the next timer.
        await new Promise(resolve => setTimeout(resolve, 0))
      }
      time = end
    },
  }
}

/** A check that records when it ran and can be held open. */
function fakeCheck() {
  const runs: number[] = []
  let hold: Promise<void> | undefined
  let release: () => void = () => {}
  return {
    runs,
    holdNext() {
      hold = new Promise(resolve => { release = resolve })
    },
    release: () => release(),
    check: (clock: SchedulerClock) => async () => {
      runs.push(clock.now())
      const waiting = hold
      hold = undefined
      await waiting
    },
  }
}

const H = 3_600_000

describe('UpdateScheduler', () => {
  it('uses a 10 s startup delay, a 6 h interval and a 1 h staleness window', () => {
    expect([STARTUP_DELAY_MS, CHECK_INTERVAL_MS, STALE_AFTER_MS]).toEqual([10_000, 6 * H, H])
  })

  it('checks silently 10 s after start, then every 6 h', async () => {
    const clock = fakeClock()
    const fake = fakeCheck()
    const scheduler = new UpdateScheduler(fake.check(clock), clock)
    scheduler.start()
    await clock.advance(9_999)
    expect(fake.runs).toEqual([])
    await clock.advance(1)
    expect(fake.runs).toEqual([10_000])
    await clock.advance(6 * H)
    expect(fake.runs).toEqual([10_000, 10_000 + 6 * H])
    await clock.advance(6 * H)
    expect(fake.runs).toHaveLength(3)
  })

  it('re-checks on page open only when the last check is older than 1 h', async () => {
    const clock = fakeClock()
    const fake = fakeCheck()
    const scheduler = new UpdateScheduler(fake.check(clock), clock)
    scheduler.start()
    await clock.advance(10_000)
    await clock.advance(H - 1)
    await scheduler.refreshIfStale()
    expect(fake.runs).toHaveLength(1)
    await clock.advance(1)
    await scheduler.refreshIfStale()
    expect(fake.runs).toHaveLength(2)
    expect(scheduler.lastCheckedAt).toBe(10_000 + H)
  })

  it('treats a page opened before the first check as stale', async () => {
    const clock = fakeClock()
    const fake = fakeCheck()
    const scheduler = new UpdateScheduler(fake.check(clock), clock)
    scheduler.start()
    await scheduler.refreshIfStale()
    expect(fake.runs).toEqual([0])
    // The startup check is then not needed again within the hour... but still runs on its timer once.
    await clock.advance(10_000)
    expect(fake.runs).toEqual([0, 10_000])
  })

  it('never runs two checks at once', async () => {
    const clock = fakeClock()
    const fake = fakeCheck()
    const scheduler = new UpdateScheduler(fake.check(clock), clock)
    fake.holdNext()
    const first = scheduler.checkNow()
    const second = scheduler.checkNow()
    const third = scheduler.refreshIfStale()
    expect(scheduler.checking).toBe(true)
    expect(fake.runs).toHaveLength(1)
    fake.release()
    await Promise.all([first, second, third])
    expect(fake.runs).toHaveLength(1)
    expect(scheduler.checking).toBe(false)
  })

  it('skips a timer tick while a check is still running and keeps the schedule', async () => {
    const clock = fakeClock()
    const fake = fakeCheck()
    const scheduler = new UpdateScheduler(fake.check(clock), clock)
    scheduler.start()
    fake.holdNext()
    await clock.advance(10_000)
    expect(fake.runs).toHaveLength(1)
    await clock.advance(6 * H)
    expect(fake.runs).toHaveLength(1)
    fake.release()
    // Let the held check finish before the next tick.
    await new Promise(resolve => setTimeout(resolve, 0))
    await clock.advance(6 * H)
    expect(fake.runs).toHaveLength(2)
  })

  it('keeps going after a failed check', async () => {
    const clock = fakeClock()
    let calls = 0
    const scheduler = new UpdateScheduler(async () => {
      calls++
      throw new Error('offline')
    }, clock)
    scheduler.start()
    await clock.advance(10_000)
    await clock.advance(6 * H)
    expect(calls).toBe(2)
    expect(scheduler.lastCheckedAt).toBeNull()
  })

  it('stops every timer', async () => {
    const clock = fakeClock()
    const fake = fakeCheck()
    const scheduler = new UpdateScheduler(fake.check(clock), clock)
    scheduler.start()
    scheduler.stop()
    expect(clock.pending()).toBe(0)
    await clock.advance(7 * H)
    expect(fake.runs).toEqual([])
  })
})
