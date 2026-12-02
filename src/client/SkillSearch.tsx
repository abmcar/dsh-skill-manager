/**
 * Keyword search over skills.sh, through the Host route. Results show name,
 * Source, install count and the skills.sh page link at once; descriptions
 * (and fresher install counts) fill in afterwards without blocking the list.
 *
 * Basic behaviour for T2. T2b (#5) adds the instant-filter, per-query cache,
 * virtualized list and visible-rows-only descriptions.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { MIN_QUERY_LENGTH, type RpcError, type SearchResponse, type SearchResult, type SkillDescription } from '../protocol.ts'
import type { SkillManagerApi } from './api-client.ts'
import type { SkillManagerKey } from './locales.ts'

/** Props of {@link SkillSearch}. */
export interface SkillSearchProps {
  readonly t: (key: SkillManagerKey, params?: Record<string, string | number>) => string
  readonly api: SkillManagerApi
  /** Pause after the last keystroke before searching. */
  readonly debounceMs?: number
}

/** Descriptions requested per result list (interim cap until #5 limits them to visible rows). */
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
  | { readonly status: 'loading' }
  | Outcome

type DescriptionState =
  | { readonly status: 'ready'; readonly value: SkillDescription }
  | { readonly status: 'failed' }

const toError = (error: unknown): RpcError => ({
  code: 'skills-sh/network',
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

const formatCount = (count: number): string => new Intl.NumberFormat().format(count)

/**
 * Fetch descriptions for the first installable results, a few at a time.
 * Results already described (or failed) during this page's life are not asked again.
 * @returns the description state of every Skill ID asked so far.
 */
function useDescriptions(api: SkillManagerApi, results: readonly SearchResult[]): ReadonlyMap<string, DescriptionState> {
  const [descriptions, setDescriptions] = useState<ReadonlyMap<string, DescriptionState>>(new Map())
  // What has been asked already, read by the fetch effect below (refs are written in effects only).
  const known = useRef(descriptions)
  useEffect(() => { known.current = descriptions }, [descriptions])

  useEffect(() => {
    const controller = new AbortController()
    const queue = results
      .filter(result => result.installable && !known.current.has(result.id))
      .slice(0, DESCRIBE_LIMIT)
      .map(result => result.id)
    const settle = (id: string, state: DescriptionState): void => {
      if (controller.signal.aborted) return
      setDescriptions(previous => new Map(previous).set(id, state))
    }
    const worker = async (): Promise<void> => {
      for (let id = queue.shift(); id !== undefined && !controller.signal.aborted; id = queue.shift()) {
        try {
          const reply = await api.call('describe', { id }, controller.signal)
          settle(id, reply.ok ? { status: 'ready', value: reply.value } : { status: 'failed' })
        } catch {
          settle(id, { status: 'failed' })
        }
      }
    }
    for (let index = 0; index < DESCRIBE_CONCURRENCY; index++) void worker()
    return () => { controller.abort() }
  }, [api, results])

  return descriptions
}

function ResultRow({ t, result, description }: {
  readonly t: SkillSearchProps['t']
  readonly result: SearchResult
  readonly description: DescriptionState | undefined
}): ReactNode {
  const installs = description?.status === 'ready' ? description.value.installs ?? result.installs : result.installs
  let detail: ReactNode = null
  if (!result.installable) {
    detail = <span style={{ opacity: 0.7 }}>{t('notInstallable')}</span>
  } else if (description === undefined) {
    detail = <span style={{ opacity: 0.5 }}>{t('descriptionLoading')}</span>
  } else if (description.status === 'failed' || description.value.description === null) {
    detail = <span style={{ opacity: 0.5 }}>{t('descriptionUnavailable')}</span>
  } else {
    detail = <span>{description.value.description}</span>
  }
  return (
    <li style={{ display: 'flex', flexDirection: 'column', gap: 2, padding: '8px 0', borderBottom: '1px solid color-mix(in srgb, currentColor 12%, transparent)' }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <a href={result.pageUrl} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 600 }}>{result.name}</a>
        <span style={{ opacity: 0.7, fontSize: 12 }}>{result.source}</span>
        <span style={{ opacity: 0.7, fontSize: 12, marginLeft: 'auto' }}>{t('installs', { count: formatCount(installs) })}</span>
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
export function SkillSearch({ t, api, debounceMs = 250 }: SkillSearchProps): ReactNode {
  const [input, setInput] = useState('')
  const [attempt, setAttempt] = useState(0)
  // The outcome remembers which request (keyword and attempt) produced it; any other request shows as loading.
  const [settled, setSettled] = useState<{ readonly key: string; readonly outcome: Outcome }>()
  const keyword = input.trim()
  const searchable = keyword.length >= MIN_QUERY_LENGTH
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
  else if (!searchable) state = { status: 'too-short' }
  else state = settled?.key === key ? settled.outcome : { status: 'loading' }

  const results = state.status === 'ready' ? state.response.results : EMPTY
  const descriptions = useDescriptions(api, results)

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
            <ResultRow key={result.id} t={t} result={result} description={descriptions.get(result.id)} />
          ))}
        </ul>
      )}
    </section>
  )
}

const EMPTY: readonly SearchResult[] = []
