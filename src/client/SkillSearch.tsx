/**
 * Keyword search over skills.sh, through the Host route. Results show name,
 * Source, install count and the skills.sh page link at once; descriptions
 * (and fresher install counts) fill in afterwards without blocking the list.
 *
 * Basic behaviour for T2. T2b (#5) adds the instant-filter, per-query cache,
 * virtualized list and visible-rows-only descriptions.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { MAX_QUERY_LENGTH, MIN_QUERY_LENGTH, type RpcError, type SearchResponse, type SearchResult, type SkillDescription } from '../protocol.ts'
import type { SkillManagerApi } from './api-client.ts'
import type { SkillManagerKey } from './locales.ts'

/** Props of {@link SkillSearch}. */
export interface SkillSearchProps {
  readonly t: (key: SkillManagerKey, params?: Record<string, string | number>) => string
  readonly api: SkillManagerApi
  /** Pause after the last keystroke before searching. */
  readonly debounceMs?: number
  /** Per-row action area (the install control). */
  readonly renderAction?: (result: SearchResult) => ReactNode
}

/** Descriptions loaded on their own per result list; other rows load on request (interim until #5 loads visible rows). */
const DESCRIBE_LIMIT = 20

/** Concurrent description requests. */
const DESCRIBE_CONCURRENCY = 4

/** Outcome of one search request. */
type Outcome =
  | { readonly status: 'ready'; readonly response: SearchResponse }
  | { readonly status: 'failed'; readonly error: RpcError }

type SearchState =
  | { readonly status: 'idle' }
  | { readonly status: 'too-short' }
  | { readonly status: 'too-long' }
  | { readonly status: 'loading' }
  | Outcome

type DescriptionState =
  | { readonly status: 'loading'; readonly token: symbol; readonly signal: AbortSignal }
  | { readonly status: 'ready'; readonly value: SkillDescription }
  | { readonly status: 'failed' }

/** A thrown call never reached skills.sh's typed outcomes: DSH refused it, or the Host answered badly. */
const toError = (error: unknown): RpcError => ({
  code: 'skill-manager/internal',
  message: error instanceof Error ? error.message : String(error),
})

/**
 * Pick the message for a failed search.
 * @returns a translated sentence; the typed skills.sh outcomes each get their own.
 */
function failureText(t: SkillSearchProps['t'], error: RpcError): string {
  switch (error.code) {
    case 'skills-sh/network': return t('errorNetwork')
    case 'skills-sh/rate-limited': return t('errorRateLimited')
    case 'skills-sh/bad-response': return t('errorBadResponse')
    default: return t('searchFailed', { message: error.message })
  }
}

/** Format an install count in the viewer's locale. */
export const formatCount = (count: number): string => new Intl.NumberFormat().format(count)

/** Run at most `limit` tasks at once; the rest wait in order. */
function createLimiter(limit: number): <T>(task: () => Promise<T>) => Promise<T> {
  let active = 0
  const waiting: Array<() => void> = []
  return async <T,>(task: () => Promise<T>): Promise<T> => {
    if (active >= limit) await new Promise<void>(resolve => waiting.push(resolve))
    active++
    try {
      return await task()
    } finally {
      active--
      waiting.shift()?.()
    }
  }
}

/** Ask the Host for one description. */
async function requestDescription(api: SkillManagerApi, id: string, signal: AbortSignal): Promise<DescriptionState> {
  try {
    const reply = await api.call('describe', { id }, signal)
    return reply.ok ? { status: 'ready', value: reply.value } : { status: 'failed' }
  } catch {
    return { status: 'failed' }
  }
}

/**
 * Descriptions for the results: the first installable ones load on their own,
 * the others (and failed ones) when their row asks. At most 4 requests run at once.
 * A loaded description is kept for the page's life; a failure is retried by the
 * next search that shows the row, or by the row's retry button.
 * @returns each Skill ID's state, and a loader for one row.
 */
function useDescriptions(api: SkillManagerApi, results: readonly SearchResult[]): {
  readonly descriptions: ReadonlyMap<string, DescriptionState>
  readonly load: (id: string) => void
} {
  const [descriptions, setDescriptions] = useState<ReadonlyMap<string, DescriptionState>>(new Map())
  const [limiter] = useState(() => createLimiter(DESCRIBE_CONCURRENCY))
  // Refs are read in effects and handlers only.
  const known = useRef(descriptions)
  useEffect(() => { known.current = descriptions }, [descriptions])
  // The current result list's lifetime; row-requested loads share it, so a new search cancels them too.
  const listSignal = useRef<AbortSignal>(undefined)

  const fetchOne = useCallback((id: string, signal: AbortSignal): void => {
    const token = Symbol(id)
    setDescriptions(previous => new Map(previous).set(id, { status: 'loading', token, signal }))
    void limiter(() => signal.aborted ? Promise.resolve(undefined) : requestDescription(api, id, signal)).then((state) => {
      setDescriptions((previous) => {
        const current = previous.get(id)
        // A newer request for the same row owns it now.
        if (current?.status !== 'loading' || current.token !== token) return previous
        const next = new Map(previous)
        if (state === undefined || signal.aborted) next.delete(id)
        else next.set(id, state)
        return next
      })
    })
  }, [api, limiter])

  useEffect(() => {
    const controller = new AbortController()
    listSignal.current = controller.signal
    for (const result of results.filter(entry => entry.installable).slice(0, DESCRIBE_LIMIT)) {
      const state = known.current.get(result.id)
      // A pending request whose owner was cancelled will not finish; start a fresh one.
      const pending = state?.status === 'loading' && !state.signal.aborted
      if (state?.status !== 'ready' && !pending) fetchOne(result.id, controller.signal)
    }
    return () => { controller.abort() }
  }, [results, fetchOne])

  const load = useCallback((id: string): void => {
    const signal = listSignal.current
    if (signal !== undefined && !signal.aborted) fetchOne(id, signal)
  }, [fetchOne])

  return { descriptions, load }
}

function ResultRow({ t, result, description, load, action }: {
  readonly t: SkillSearchProps['t']
  readonly action: ReactNode
  readonly result: SearchResult
  readonly description: DescriptionState | undefined
  readonly load: (id: string) => void
}): ReactNode {
  const installs = description?.status === 'ready' ? description.value.installs ?? result.installs : result.installs
  const muted = { opacity: 0.6 }
  const linkButton = { padding: 0, border: 'none', background: 'none', color: 'inherit', textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }
  let detail: ReactNode
  if (!result.installable) {
    detail = <span style={muted}>{t('notInstallable')}</span>
  } else if (description === undefined) {
    detail = <button type="button" style={linkButton} onClick={() => load(result.id)}>{t('loadDescription')}</button>
  } else if (description.status === 'loading') {
    detail = <span style={muted}>{t('descriptionLoading')}</span>
  } else if (description.status === 'failed') {
    detail = (
      <span style={muted}>
        {t('descriptionFailed')}{' '}
        <button type="button" style={linkButton} onClick={() => load(result.id)}>{t('retry')}</button>
      </span>
    )
  } else if (description.value.description === null) {
    detail = <span style={muted}>{t('descriptionUnavailable')}</span>
  } else {
    detail = <span>{description.value.description}</span>
  }
  return (
    <li aria-label={result.id} style={{ display: 'flex', flexDirection: 'column', gap: 2, padding: '8px 0', borderBottom: '1px solid color-mix(in srgb, currentColor 12%, transparent)' }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
        {/* Only Installable skills have a skills.sh page (ADR-0001). */}
        {result.installable
          ? <a href={result.pageUrl} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 600 }}>{result.name}</a>
          : <span style={{ fontWeight: 600 }}>{result.name}</span>}
        <span style={{ opacity: 0.7, fontSize: 12 }}>{result.source}</span>
        <span style={{ opacity: 0.7, fontSize: 12, marginLeft: 'auto' }}>{t('installs', { count: formatCount(installs) })}</span>
        {action}
      </div>
      <div style={{ fontSize: 13 }}>{detail}</div>
    </li>
  )
}

/**
 * Render the search box and its results.
 * @param props - translator, Host API and debounce.
 * @returns the search section.
 */
export function SkillSearch({ t, api, debounceMs = 250, renderAction }: SkillSearchProps): ReactNode {
  const [input, setInput] = useState('')
  const [attempt, setAttempt] = useState(0)
  // The outcome remembers which request (keyword and attempt) produced it; any other request shows as loading.
  const [settled, setSettled] = useState<{ readonly key: string; readonly outcome: Outcome }>()
  const keyword = input.trim()
  const searchable = keyword.length >= MIN_QUERY_LENGTH && keyword.length <= MAX_QUERY_LENGTH
  const key = `${attempt}\n${keyword}`
  const retry = useCallback(() => { setAttempt(value => value + 1) }, [])

  useEffect(() => {
    if (!searchable) return
    const controller = new AbortController()
    const settle = (outcome: Outcome): void => {
      if (!controller.signal.aborted) setSettled({ key, outcome })
    }
    const timer = setTimeout(() => {
      api.call('search', { query: keyword }, controller.signal).then(
        reply => settle(reply.ok ? { status: 'ready', response: reply.value } : { status: 'failed', error: reply.error }),
        (error: unknown) => settle({ status: 'failed', error: toError(error) }),
      )
    }, debounceMs)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [api, key, keyword, searchable, debounceMs])

  let state: SearchState
  if (keyword === '') state = { status: 'idle' }
  else if (keyword.length < MIN_QUERY_LENGTH) state = { status: 'too-short' }
  else if (!searchable) state = { status: 'too-long' }
  else state = settled?.key === key ? settled.outcome : { status: 'loading' }

  const results = state.status === 'ready' ? state.response.results : EMPTY
  const { descriptions, load } = useDescriptions(api, results)

  return (
    <section aria-labelledby="skill-search-title" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <h3 id="skill-search-title" style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>{t('searchTitle')}</h3>
      <input
        type="search"
        value={input}
        onChange={event => setInput(event.target.value)}
        placeholder={t('searchPlaceholder')}
        aria-label={t('searchLabel')}
        style={{ padding: '6px 8px', font: 'inherit' }}
      />
      {state.status === 'idle' && <p style={{ margin: 0, opacity: 0.7 }}>{t('searchHint')}</p>}
      {state.status === 'too-short' && <p style={{ margin: 0, opacity: 0.7 }}>{t('queryTooShort')}</p>}
      {state.status === 'too-long' && <p style={{ margin: 0, opacity: 0.7 }}>{t('queryTooLong', { max: MAX_QUERY_LENGTH })}</p>}
      {state.status === 'loading' && <p role="status" style={{ margin: 0 }}>{t('searching')}</p>}
      {state.status === 'failed' && (
        <div role="alert">
          <p style={{ margin: 0 }}>{failureText(t, state.error)}</p>
          <button type="button" onClick={retry}>{t('retry')}</button>
        </div>
      )}
      {state.status === 'ready' && state.response.results.length === 0 && (
        <p style={{ margin: 0 }}>{t('noResults', { query: state.response.query })}</p>
      )}
      {state.status === 'ready' && state.response.results.length > 0 && (
        <ul aria-label={t('resultsLabel')} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {state.response.results.map(result => (
            <ResultRow key={result.id} t={t} result={result} description={descriptions.get(result.id)} load={load} action={renderAction?.(result)} />
          ))}
        </ul>
      )}
    </section>
  )
}

const EMPTY: readonly SearchResult[] = []
