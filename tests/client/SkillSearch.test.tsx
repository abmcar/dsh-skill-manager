// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { en, type SkillManagerKey } from '../../src/client/locales.ts'
import type { SkillManagerApi } from '../../src/client/api-client.ts'
import { SkillSearch, formatCount } from '../../src/client/SkillSearch.tsx'
import type { RpcResult, SearchResponse, SearchResult, SkillDescription } from '../../src/protocol.ts'

afterEach(cleanup)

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
    expect(calls.map(call => call.method)).toEqual(['search'])
  })

  it('shows a description failure in place, with a retry that recovers', async () => {
    let fail = true
    const { api } = fakeApi({
      search: ({ query }) => ok({ query, results: [result('a/b/c')] }),
      describe: ({ id }) => fail
        ? Promise.resolve({ ok: false, error: { code: 'skills-sh/rate-limited', message: 'slow' } })
        : ok({ id, description: 'Does C', installs: null, publisher: null }),
    })
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('cc')
    const row = (await screen.findByRole('link', { name: 'c' })).closest('li')!
    await within(row).findByText(en.descriptionFailed, { exact: false })
    fail = false
    fireEvent.click(within(row).getByRole('button', { name: en.retry }))
    expect(await within(row).findByText('Does C')).toBeTruthy()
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
    await screen.findByText(en.descriptionFailed, { exact: false })
    fail = false
    type('ccc')
    expect(await screen.findByText('Does C')).toBeTruthy()
    expect(calls.filter(call => call.method === 'describe')).toHaveLength(2)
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

  it('loads descriptions past the first 20 only when their row asks', async () => {
    const results = Array.from({ length: 25 }, (_, index) => result(`o/r/s${index}`))
    const { api, calls } = fakeApi({
      search: ({ query }) => ok({ query, results }),
      describe: describedAs('About'),
    })
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('ss')
    await screen.findByText('About o/r/s19')
    expect(calls.filter(call => call.method === 'describe')).toHaveLength(20)
    const row = screen.getByRole('link', { name: 's24' }).closest('li')!
    expect(row.textContent).not.toContain(en.descriptionLoading)
    fireEvent.click(within(row).getByRole('button', { name: en.loadDescription }))
    expect(await within(row).findByText('About o/r/s24')).toBeTruthy()
  })

  it('describes at most 4 skills at a time', async () => {
    let active = 0
    let peak = 0
    const results = Array.from({ length: 10 }, (_, index) => result(`o/r/s${index}`))
    const { api } = fakeApi({
      search: ({ query }) => ok({ query, results }),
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

  it('restarts descriptions whose search was replaced by one with the same rows', async () => {
    const pending: Array<{ signal: AbortSignal; finish: () => void }> = []
    const { api } = fakeApi({
      search: ({ query }) => ok({ query, results: [result('a/b/c')] }),
      describe: ({ id }, signal) => new Promise((resolve) => {
        pending.push({ signal: signal!, finish: () => resolve({ ok: true, value: { id, description: `Does ${id}`, installs: null, publisher: null } }) })
      }),
    })
    render(<SkillSearch t={t} api={api} debounceMs={0} />)
    type('cc')
    await vi.waitFor(() => expect(pending).toHaveLength(1))
    type('ccc')
    await vi.waitFor(() => expect(pending).toHaveLength(2))
    expect(pending[0]!.signal.aborted).toBe(true)
    pending[1]!.finish()
    expect(await screen.findByText('Does a/b/c')).toBeTruthy()
  })

  it('waits for typing to pause before searching', async () => {
    const { api, calls } = fakeApi({ search: ({ query }) => ok({ query, results: [] }) })
    render(<SkillSearch t={t} api={api} debounceMs={30} />)
    type('re')
    type('rea')
    type('react')
    await screen.findByText(t('noResults', { query: 'react' }))
    expect(calls).toEqual([{ method: 'search', payload: { query: 'react' } }])
  })
})
