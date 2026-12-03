// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { en, type SkillManagerKey } from '../../src/client/locales.ts'
import type { SkillManagerApi } from '../../src/client/api-client.ts'
import { SkillSearch, formatCount } from '../../src/client/SkillSearch.tsx'
import { createSearchCache } from '../../src/client/search-cache.ts'
import { ROW_HEIGHT, layout, useFakeLayout } from './layout.ts'
import type { RpcResult, SearchResponse, SearchResult, SkillDescription } from '../../src/protocol.ts'

afterEach(cleanup)

useFakeLayout()

function t(key: SkillManagerKey, params?: Record<string, string | number>): string {
  return en[key].replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? ''))
}

type Handler<P, R> = (payload: P, signal?: AbortSignal) => Promise<RpcResult<R>>

/** A fake Host route: one handler per method, every call recorded. */
function fakeApi(handlers: {
  search?: Handler<{ query: string }, SearchResponse>
  describe?: Handler<{ id: string }, SkillDescription>
}) {
  const calls: Array<{ method: string; payload: unknown }> = []
  const call = vi.fn<(method: string, payload: unknown, signal?: AbortSignal) => Promise<unknown>>(async (method, payload, signal) => {
    calls.push({ method, payload })
    const handler = (handlers as Record<string, Handler<unknown, unknown> | undefined>)[method]
    if (handler === undefined) throw new Error(`unexpected ${method}`)
    return handler(payload, signal)
  })
  return { api: { call } as unknown as SkillManagerApi, calls }
}

const result = (id: string, overrides: Partial<SearchResult> = {}): SearchResult => {
  const slug = id.split('/').at(-1) ?? id
  return {
    id,
    source: id.slice(0, id.length - slug.length - 1),
    slug,
    name: slug,
    installs: 1200,
    installable: true,
    pageUrl: `https://skills.sh/${id}`,
    ...overrides,
  }
}

const ok = <T,>(value: T): Promise<RpcResult<T>> => Promise.resolve({ ok: true, value })
const describedAs = (description: string): Handler<{ id: string }, SkillDescription> =>
  ({ id }) => ok({ id, description: `${description} ${id}`, installs: 5000, publisher: null })

function type(value: string): void {
  fireEvent.change(screen.getByRole('searchbox'), { target: { value } })
}

describe('SkillSearch states', () => {
  it('shows a hint before anything is typed', () => {
    const { api, calls } = fakeApi({})
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    expect(screen.getByText(en.searchHint)).toBeTruthy()
    expect(calls).toEqual([])
  })

  it('asks for a longer keyword without searching', async () => {
    const { api, calls } = fakeApi({})
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type(' r ')
    expect(screen.getByText(en.queryTooShort)).toBeTruthy()
    await new Promise(resolve => setTimeout(resolve, 5))
    expect(calls).toEqual([])
  })

  it('refuses an over-long keyword without searching', async () => {
    const { api, calls } = fakeApi({})
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('x'.repeat(201))
    expect(screen.getByText(t('queryTooLong', { max: 200 }))).toBeTruthy()
    await new Promise(resolve => setTimeout(resolve, 5))
    expect(calls).toEqual([])
  })

  it('shows a loading state while searching', async () => {
    const { api } = fakeApi({ search: () => new Promise(() => {}) })
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('react')
    expect(await screen.findByText(en.searching)).toBeTruthy()
  })

  it('says when nothing matched', async () => {
    const { api } = fakeApi({ search: ({ query }) => ok({ query, results: [] }) })
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('zzzz')
    expect(await screen.findByText(t('noResults', { query: 'zzzz' }))).toBeTruthy()
  })

  it('shows a network failure with a retry that recovers', async () => {
    let fail = true
    const { api } = fakeApi({
      search: ({ query }) => fail
        ? Promise.resolve({ ok: false, error: { code: 'skills-sh/network', message: 'could not reach skills.sh' } })
        : ok({ query, results: [result('a/b/react')] }),
      describe: describedAs('Does'),
    })
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('react')
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(en.errorNetwork)
    fail = false
    fireEvent.click(within(alert).getByRole('button', { name: en.retry }))
    expect(await screen.findByRole('link', { name: 'react' })).toBeTruthy()
  })

  it('distinguishes a rate limit from a transport failure', async () => {
    const { api } = fakeApi({
      search: () => Promise.resolve({ ok: false, error: { code: 'skills-sh/rate-limited', message: 'slow down' } }),
    })
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('react')
    expect((await screen.findByRole('alert')).textContent).toContain(en.errorRateLimited)
  })

  it('shows a Host or DSH failure as is, not as a skills.sh outage', async () => {
    const { api } = fakeApi({ search: () => Promise.reject(new Error('Skill Manager request failed: HTTP 403')) })
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('react')
    const text = (await screen.findByRole('alert')).textContent
    expect(text).toContain('HTTP 403')
    expect(text).not.toContain(en.errorNetwork)
  })
})

describe('SkillSearch results', () => {
  it('shows name, Source, install count, page link and a description filled in later', async () => {
    let finishDescribe = (): void => {}
    const { api } = fakeApi({
      search: ({ query }) => ok({ query, results: [result('vercel-labs/agent-skills/react-best', { name: 'React Best', installs: 1200 })] }),
      describe: ({ id }) => new Promise((resolve) => {
        finishDescribe = () => resolve({ ok: true, value: { id, description: 'Guidelines for React', installs: 953561, publisher: 'vercel-labs' } })
      }),
    })
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('react')
    const link = await screen.findByRole('link', { name: 'React Best' })
    expect(link.getAttribute('href')).toBe('https://skills.sh/vercel-labs/agent-skills/react-best')
    const row = link.closest('li')!
    expect(row.textContent).toContain('vercel-labs/agent-skills')
    expect(row.textContent).toContain(t('installs', { count: formatCount(1200) }))
    // The list is shown before the description arrives.
    expect(row.textContent).toContain(en.descriptionLoading)
    finishDescribe()
    expect(await within(row).findByText('Guidelines for React')).toBeTruthy()
    expect(row.textContent).toContain(t('installs', { count: formatCount(953561) }))
  })

  it('marks results that are not installable and never describes them', async () => {
    const { api, calls } = fakeApi({
      search: ({ query }) => ok({ query, results: [result('mintlify.com/mintlify', { installable: false })] }),
    })
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('mint')
    const row = (await screen.findByText('mintlify')).closest('li')!
    expect(row.textContent).toContain(en.notInstallable)
    // No skills.sh page exists for it, so the name is not a link.
    expect(within(row).queryByRole('link')).toBeNull()
    await new Promise(resolve => setTimeout(resolve, 5))
    expect(calls.map(call => call.method)).toEqual(['search'])
  })

  it('says when a skill page has no description', async () => {
    const { api } = fakeApi({
      search: ({ query }) => ok({ query, results: [result('a/b/c')] }),
      describe: ({ id }) => ok({ id, description: null, installs: null, publisher: null }),
    })
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('cc')
    expect(await screen.findByText(en.descriptionUnavailable)).toBeTruthy()
  })

  it('waits 150 ms after the last keystroke before searching', async () => {
    const { api, calls } = fakeApi({ search: ({ query }) => ok({ query, results: [] }) })
    render(<SkillSearch t={t} api={api} />)
    type('re')
    type('rea')
    type('react')
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(calls).toEqual([])
    await screen.findByText(t('noResults', { query: 'react' }))
    expect(calls).toEqual([{ method: 'search', payload: { query: 'react' } }])
  })

  it('cancels a stale search so older results never replace newer ones', async () => {
    const signals: AbortSignal[] = []
    let releaseFirst = (): void => {}
    const { api } = fakeApi({
      search: ({ query }, signal) => {
        signals.push(signal!)
        if (query === 're') {
          return new Promise((resolve) => {
            releaseFirst = () => resolve({ ok: true, value: { query, results: [result('o/r/old')] } })
          })
        }
        return ok({ query, results: [result('o/r/new')] })
      },
      describe: describedAs('Does'),
    })
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('re')
    await vi.waitFor(() => expect(signals).toHaveLength(1))
    type('react')
    expect(await screen.findByRole('link', { name: 'new' })).toBeTruthy()
    expect(signals[0]!.aborted).toBe(true)
    releaseFirst()
    await new Promise(resolve => setTimeout(resolve, 5))
    expect(screen.queryByRole('link', { name: 'old' })).toBeNull()
  })
})

describe('SkillSearch refinement', () => {
  /** A search for `re` answers at once; every longer query waits until released. */
  function refiningApi() {
    const pending = new Map<string, (results: SearchResult[]) => void>()
    const fake = fakeApi({
      search: ({ query }) => query === 're'
        ? ok({ query, results: [result('o/r/react'), result('o/r/redux'), result('o/r/remix')] })
        : new Promise((resolve) => { pending.set(query, results => resolve({ ok: true, value: { query, results } })) }),
      describe: describedAs('About'),
    })
    return { ...fake, pending }
  }

  const rowNames = () => screen.getAllByRole('listitem').map(row => within(row).getByRole('link').textContent)

  it('filters the previous results at once, then silently swaps in the answer', async () => {
    const { api, pending } = refiningApi()
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('re')
    await screen.findByRole('link', { name: 'remix' })
    type('red')
    // Same render as the keystroke: no wait for the debounce or the request.
    expect(rowNames()).toEqual(['redux'])
    // Typing on past every match keeps the rows on screen; unrelated earlier rows do not come back.
    type('redx')
    expect(rowNames()).toEqual(['redux'])
    type('zz')
    expect(rowNames()).toEqual(['redux'])
    type('red')
    await vi.waitFor(() => expect(pending.has('red')).toBe(true))
    pending.get('red')!([result('o/r/redux'), result('o/r/redwood')])
    expect(await screen.findByRole('link', { name: 'redwood' })).toBeTruthy()
    expect(rowNames()).toEqual(['redux', 'redwood'])
  })

  it('never shows an empty state between keystrokes', async () => {
    const { api } = refiningApi()
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('re')
    await screen.findByRole('link', { name: 'remix' })
    for (const keyword of ['rea', 'reac', 'reacx', 'reacxy', 'rxy', 'zz']) {
      type(keyword)
      // Even when no previous row matches, the list stays until the answer comes.
      expect(screen.getAllByRole('listitem').length).toBeGreaterThan(0)
      expect(screen.queryByText(t('noResults', { query: keyword }))).toBeNull()
    }
  })

  it('narrows from the whole answer again after a cached keyword comes back', async () => {
    const { api } = refiningApi()
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('re')
    await screen.findByRole('link', { name: 'remix' })
    type('red')
    expect(rowNames()).toEqual(['redux'])
    type('re')
    expect(rowNames()).toEqual(['react', 'redux', 'remix'])
    type('zz')
    expect(rowNames()).toEqual(['react', 'redux', 'remix'])
  })

  it('does not show an old failure while the same keyword is searched again', async () => {
    let fail = true
    let release = (): void => {}
    const { api } = fakeApi({
      search: ({ query }) => {
        if (query === 're') return ok({ query, results: [result('o/r/react')] })
        if (fail) return Promise.resolve({ ok: false, error: { code: 'skills-sh/network', message: 'offline' } })
        return new Promise((resolve) => { release = () => resolve({ ok: true, value: { query, results: [result('o/r/redux')] } }) })
      },
      describe: describedAs('About'),
    })
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('re')
    await screen.findByRole('link', { name: 'react' })
    type('red')
    await screen.findByRole('alert')
    fail = false
    type('re')
    type('red')
    await vi.waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    release()
    expect(await screen.findByRole('link', { name: 'redux' })).toBeTruthy()
  })

  it('answers a repeated query from the cache without a request', async () => {
    const { api, calls, pending } = refiningApi()
    render(<SkillSearch t={t} api={api} debounceMs={0} cache={createSearchCache()} />)
    type('re')
    await screen.findByRole('link', { name: 'remix' })
    type('rem')
    await vi.waitFor(() => expect(pending.has('rem')).toBe(true))
    pending.get('rem')!([result('o/r/remix'), result('o/r/remotion')])
    await screen.findByRole('link', { name: 'remotion' })
    const searches = () => calls.filter(call => call.method === 'search').length
    expect(searches()).toBe(2)
    type('re')
    // Deleting a character is instant and complete: the cached answer, not a filter.
    expect(rowNames()).toEqual(['react', 'redux', 'remix'])
    type('rem')
    expect(rowNames()).toEqual(['remix', 'remotion'])
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(searches()).toBe(2)
  })

  it('searches again once a cached answer is 5 minutes old', async () => {
    let now = 0
    const { api, calls } = refiningApi()
    render(<SkillSearch t={t} api={api} debounceMs={0} cache={createSearchCache({ now: () => now })} />)
    type('re')
    await screen.findByRole('link', { name: 'remix' })
    type('rex')
    now = 5 * 60_000
    type('re')
    await vi.waitFor(() => expect(calls.filter(call => call.method === 'search' && (call.payload as { query: string }).query === 're')).toHaveLength(2))
  })
})

describe('SkillSearch cache expiry', () => {
  it('shows an expired answer as pending while it is searched again', async () => {
    let now = 0
    let release = (): void => {}
    let first = true
    const { api } = fakeApi({
      search: ({ query }) => {
        if (first) {
          first = false
          return ok({ query, results: [] })
        }
        return new Promise((resolve) => { release = () => resolve({ ok: true, value: { query, results: [] } }) })
      },
    })
    render(<SkillSearch t={t} api={api} debounceMs={0} cache={createSearchCache({ now: () => now })} />)
    type('zzz')
    await screen.findByText(t('noResults', { query: 'zzz' }))
    type('')
    now = 5 * 60_000
    type('zzz')
    expect(screen.getByText(en.searching)).toBeTruthy()
    expect(screen.queryByText(t('noResults', { query: 'zzz' }))).toBeNull()
    await vi.waitFor(() => expect(release).not.toBe(undefined))
    await new Promise(resolve => setTimeout(resolve, 5))
    release()
    expect(await screen.findByText(t('noResults', { query: 'zzz' }))).toBeTruthy()
  })
})

describe('SkillSearch long lists and descriptions', () => {
  const many = (count: number) => Array.from({ length: count }, (_, index) => result(`o/r/s${index}`))
  const describedIds = (calls: Array<{ method: string; payload: unknown }>) =>
    calls.filter(call => call.method === 'describe').map(call => (call.payload as { id: string }).id)

  it('renders 100 results through a virtual list and describes only the visible rows', async () => {
    const { api, calls } = fakeApi({ search: ({ query }) => ok({ query, results: many(100) }), describe: describedAs('About') })
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('ss')
    await screen.findByText('About o/r/s4')
    // Five rows fit; a few more are rendered ahead, but far from all 100.
    expect(screen.getAllByRole('listitem').length).toBeLessThan(15)
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(describedIds(calls)).toEqual(['o/r/s0', 'o/r/s1', 'o/r/s2', 'o/r/s3', 'o/r/s4'])
  })

  it('describes rows as they scroll into view', async () => {
    const { api, calls } = fakeApi({ search: ({ query }) => ok({ query, results: many(100) }), describe: describedAs('About') })
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('ss')
    await screen.findByText('About o/r/s4')
    const viewport = document.querySelector<HTMLElement>('[data-results-viewport]')!
    viewport.scrollTop = 50 * ROW_HEIGHT
    fireEvent.scroll(viewport)
    // Once the scroll settles, the rows now on screen load: five or six (one may be cut off), far down, none in between.
    await vi.waitFor(() => expect(describedIds(calls).length).toBeGreaterThan(5), { timeout: 3000 })
    await new Promise(resolve => setTimeout(resolve, 20))
    const later = describedIds(calls).slice(5).map(id => Number(id.slice('o/r/s'.length)))
    expect(later.length).toBeGreaterThanOrEqual(5)
    expect(later.length).toBeLessThanOrEqual(6)
    expect(later[0]).toBeGreaterThan(30)
    expect(later).toEqual(later.map((_, offset) => later[0]! + offset))
    expect(await screen.findByText(`About o/r/s${later[4]}`)).toBeTruthy()
  })

  it('describes at most 4 skills at a time', async () => {
    layout.viewportHeight = 10 * ROW_HEIGHT
    let active = 0
    let peak = 0
    const { api } = fakeApi({
      search: ({ query }) => ok({ query, results: many(10) }),
      describe: async ({ id }) => {
        active++
        peak = Math.max(peak, active)
        await new Promise(resolve => setTimeout(resolve, 2))
        active--
        return { ok: true, value: { id, description: `about ${id}`, installs: null, publisher: null } }
      },
    })
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('ss')
    expect(await screen.findByText('about o/r/s9')).toBeTruthy()
    expect(peak).toBe(4)
  })

  it('keeps a loaded description for later searches', async () => {
    const { api, calls } = fakeApi({ search: ({ query }) => ok({ query, results: [result('a/b/c')] }), describe: describedAs('Does') })
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('cc')
    await screen.findByText('Does a/b/c')
    type('ccc')
    await screen.findByText('Does a/b/c')
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(describedIds(calls)).toEqual(['a/b/c'])
  })

  it('pauses every description request while skills.sh is rate-limiting', async () => {
    let first = true
    const { api, calls } = fakeApi({
      search: ({ query }) => ok({ query, results: many(5) }),
      describe: ({ id }) => {
        if (first) {
          first = false
          return Promise.resolve({ ok: false, error: { code: 'skills-sh/rate-limited', message: 'slow down', retryAfterMs: 400 } })
        }
        return ok({ id, description: `About ${id}`, installs: null, publisher: null })
      },
    })
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('ss')
    await screen.findByText('About o/r/s3')
    await new Promise(resolve => setTimeout(resolve, 30))
    // Four started together; the fifth waits out the cooldown with the limited one.
    expect(describedIds(calls)).toHaveLength(4)
    expect(screen.queryByText('About o/r/s4')).toBeNull()
    expect(await screen.findByText('About o/r/s0', {}, { timeout: 2000 })).toBeTruthy()
    expect(await screen.findByText('About o/r/s4')).toBeTruthy()
    expect(describedIds(calls)).toHaveLength(6)
  })

  it('keeps to 4 requests when several rate-limited rows are queued again at once', async () => {
    layout.viewportHeight = 6 * ROW_HEIGHT
    let active = 0
    let peak = 0
    const limited = new Set<string>()
    const { api } = fakeApi({
      search: ({ query }) => ok({ query, results: many(6) }),
      describe: async ({ id }) => {
        active++
        peak = Math.max(peak, active)
        await new Promise(resolve => setTimeout(resolve, 5))
        active--
        if (!limited.has(id)) {
          limited.add(id)
          return { ok: false, error: { code: 'skills-sh/rate-limited', message: 'slow', retryAfterMs: 0 } }
        }
        return { ok: true, value: { id, description: `About ${id}`, installs: null, publisher: null } }
      },
    })
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('ss')
    expect(await screen.findByText('About o/r/s5', {}, { timeout: 2000 })).toBeTruthy()
    expect(peak).toBe(4)
  })

  it('fails a row at once when skills.sh asks to wait longer than an automatic retry', async () => {
    const { api, calls } = fakeApi({
      search: ({ query }) => ok({ query, results: [result('a/b/c')] }),
      describe: () => Promise.resolve({ ok: false, error: { code: 'skills-sh/rate-limited', message: 'slow down', retryAfterMs: 600_000 } }),
    })
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('cc')
    const row = (await screen.findByRole('link', { name: 'c' })).closest('li')!
    await within(row).findByText(en.descriptionRateLimited)
    // Retry is offered, but the request waits for skills.sh's whole cooldown.
    fireEvent.click(within(row).getByRole('button', { name: en.retry }))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(describedIds(calls)).toEqual(['a/b/c'])
  })

  it('cancels running description requests for rows a new search replaced', async () => {
    const signals = new Map<string, AbortSignal>()
    const { api, calls } = fakeApi({
      search: ({ query }) => ok({ query, results: query === 'old' ? many(4) : [result('x/y/fresh')] }),
      describe: ({ id }, signal) => {
        signals.set(id, signal!)
        return id === 'x/y/fresh' ? ok({ id, description: 'Fresh', installs: null, publisher: null }) : new Promise(() => {})
      },
    })
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('old')
    await vi.waitFor(() => expect(describedIds(calls)).toHaveLength(4))
    type('new')
    // All four slots were busy with the old rows; the new row still loads at once.
    expect(await screen.findByText('Fresh')).toBeTruthy()
    expect(['o/r/s0', 'o/r/s1', 'o/r/s2', 'o/r/s3'].every(id => signals.get(id)!.aborted)).toBe(true)
  })

  it('says why a description failed, with no retry for a missing page', async () => {
    const { api } = fakeApi({
      search: ({ query }) => ok({ query, results: [result('a/b/gone')] }),
      describe: () => Promise.resolve({ ok: false, error: { code: 'skills-sh/not-found', message: 'no page' } }),
    })
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('gone')
    const row = (await screen.findByRole('link', { name: 'gone' })).closest('li')!
    await within(row).findByText(en.descriptionMissing)
    expect(within(row).queryByRole('button', { name: en.retry })).toBeNull()
  })

  it('offers a retry for a network failure that recovers', async () => {
    let fail = true
    const { api } = fakeApi({
      search: ({ query }) => ok({ query, results: [result('a/b/c')] }),
      describe: ({ id }) => fail
        ? Promise.resolve({ ok: false, error: { code: 'skills-sh/network', message: 'offline' } })
        : ok({ id, description: 'Does C', installs: null, publisher: null }),
    })
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('cc')
    const row = (await screen.findByRole('link', { name: 'c' })).closest('li')!
    await within(row).findByText(en.descriptionNetwork, { exact: false })
    fail = false
    fireEvent.click(within(row).getByRole('button', { name: en.retry }))
    expect(await within(row).findByText('Does C')).toBeTruthy()
  })

  it('shows a Host failure with its message', async () => {
    const { api } = fakeApi({
      search: ({ query }) => ok({ query, results: [result('a/b/c')] }),
      describe: () => Promise.reject(new Error('Skill Manager request failed: HTTP 403')),
    })
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('cc')
    expect(await screen.findByText(t('descriptionFailed', { message: 'Skill Manager request failed: HTTP 403' }), { exact: false })).toBeTruthy()
  })

  it('asks again for a failed description when a later search shows the row', async () => {
    let fail = true
    const { api, calls } = fakeApi({
      search: ({ query }) => ok({ query, results: [result('a/b/c')] }),
      describe: ({ id }) => fail
        ? Promise.reject(new Error('offline'))
        : ok({ id, description: 'Does C', installs: null, publisher: null }),
    })
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('cc')
    await screen.findByText(t('descriptionFailed', { message: 'offline' }), { exact: false })
    fail = false
    type('ccc')
    expect(await screen.findByText('Does C')).toBeTruthy()
    expect(describedIds(calls)).toHaveLength(2)
  })
})
