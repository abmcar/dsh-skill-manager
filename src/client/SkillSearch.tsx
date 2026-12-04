/**
 * Keyword search over skills.sh, through the Host route, built to feel instant:
 *
 * - A 150 ms debounce; a newer keystroke aborts the stale request, and an
 *   answer is only ever shown for the keyword that asked for it.
 * - While a request is pending, the rows already on screen are filtered by the
 *   new keyword at once, then silently replaced by the answer. The list never
 *   flashes empty between keystrokes.
 * - Answers are cached per keyword for 5 minutes, so deleting characters or
 *   repeating a search makes no request.
 * - Up to 100 results render through DSH's shared virtual list
 *   (`@tanstack/react-virtual`); descriptions load only for rows on screen
 *   (see {@link createDescriptionLoader}).
 */
import { useVirtualizer } from '@tanstack/react-virtual'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { MAX_QUERY_LENGTH, MIN_QUERY_LENGTH, type RpcError, type SearchResponse, type SearchResult } from '../protocol.ts'
import type { SkillManagerApi } from './api-client.ts'
import { createDescriptionLoader, isRetryable, type DescriptionLoader, type DescriptionState } from './description-loader.ts'
import type { SkillManagerKey } from './locales.ts'
import { sharedSearchCache, type SearchCache } from './search-cache.ts'

type Translate = (key: SkillManagerKey, params?: Record<string, string | number>) => string

/** Props of {@link SkillSearch}. */
export interface SkillSearchProps {
  readonly t: Translate
  readonly api: SkillManagerApi
  /** Pause after the last keystroke before searching. Default 150 ms. */
  readonly debounceMs?: number
  /** Answer cache; defaults to one shared by every search over the same `api`. */
  readonly cache?: SearchCache
  /** Per-result action (for example Install), shown at the end of the row's first line. */
  readonly renderAction?: (result: SearchResult) => ReactNode
  /** Told the Skill IDs the results list whenever they change (none while no results show). */
  readonly onListed?: (ids: ReadonlySet<string>) => void
}

/** Estimated row height before a row is measured: a name line plus a two-line description. */
const ROW_ESTIMATE_PX = 88

/** Rows rendered beyond each edge of the viewport, for smooth scrolling. */
const OVERSCAN_ROWS = 4

/** Outcome of one search request. */
type Outcome =
  | { readonly status: 'ready'; readonly response: SearchResponse }
  | { readonly status: 'failed'; readonly error: RpcError }

/** A thrown call never reached skills.sh's typed outcomes: DSH refused it, or the Host answered badly. */
const toError = (error: unknown): RpcError => ({
  code: 'skill-manager/internal',
  message: error instanceof Error ? error.message : String(error),
})

/**
 * Pick the message for a failed search.
 * @returns a translated sentence; the typed skills.sh outcomes each get their own.
 */
function failureText(t: Translate, error: RpcError): string {
  switch (error.code) {
    case 'skills-sh/network': return t('errorNetwork')
    case 'skills-sh/rate-limited': return t('errorRateLimited')
    case 'skills-sh/bad-response': return t('errorBadResponse')
    default: return t('searchFailed', { message: error.message })
  }
}

/** Format an install count in the viewer's locale. */
export const formatCount = (count: number): string => new Intl.NumberFormat().format(count)

/**
 * Filter rows by a keyword on the page, as a stand-in until skills.sh answers.
 * @returns the rows whose name, slug or Source contains every word of the keyword.
 */
function filterResults(results: readonly SearchResult[], keyword: string): readonly SearchResult[] {
  const words = keyword.toLowerCase().split(/\s+/).filter(word => word !== '')
  return results.filter((result) => {
    const text = `${result.name} ${result.slug} ${result.source}`.toLowerCase()
    return words.every(word => text.includes(word))
  })
}

function descriptionDetail(t: Translate, description: DescriptionState | undefined, retry: () => void): ReactNode {
  const muted = { opacity: 0.6 }
  if (description === undefined || description.status === 'loading') return <span style={muted}>{t('descriptionLoading')}</span>
  if (description.status === 'ready') {
    return description.value.description === null
      ? <span style={muted}>{t('descriptionUnavailable')}</span>
      : <span>{description.value.description}</span>
  }
  const reasons = {
    'not-found': t('descriptionMissing'),
    'rate-limited': t('descriptionRateLimited'),
    'network': t('descriptionNetwork'),
    'bad-response': t('descriptionBadResponse'),
    'other': t('descriptionFailed', { message: description.message }),
  }
  const linkButton = { padding: 0, border: 'none', background: 'none', color: 'inherit', textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }
  return (
    <span style={muted}>
      {reasons[description.reason]}
      {isRetryable(description.reason) && (
        <>
          {' '}
          <button type="button" style={linkButton} onClick={retry}>{t('retry')}</button>
        </>
      )}
    </span>
  )
}

function ResultRow({ t, result, description, retry, action }: {
  readonly t: Translate
  readonly action: ReactNode
  readonly result: SearchResult
  readonly description: DescriptionState | undefined
  readonly retry: (id: string) => void
}): ReactNode {
  const installs = description?.status === 'ready' ? description.value.installs ?? result.installs : result.installs
  return (
    <>
      <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
        {/* Only Installable skills have a skills.sh page (ADR-0001). */}
        {result.installable
          ? <a href={result.pageUrl} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 600 }}>{result.name}</a>
          : <span style={{ fontWeight: 600 }}>{result.name}</span>}
        <span style={{ opacity: 0.7, fontSize: 12 }}>{result.source}</span>
        <span style={{ opacity: 0.7, fontSize: 12, marginLeft: 'auto' }}>{t('installs', { count: formatCount(installs) })}</span>
        {action}
      </div>
      <div style={{ fontSize: 13 }}>
        {result.installable
          ? descriptionDetail(t, description, () => retry(result.id))
          : <span style={{ opacity: 0.6 }}>{t('notInstallable')}</span>}
      </div>
    </>
  )
}

/** The result rows, virtualized; tells the loader which installable rows are on screen once scrolling stops. */
function ResultList({ t, results, keyword, busy, loader, renderAction }: {
  readonly t: Translate
  readonly renderAction: SkillSearchProps['renderAction']
  readonly results: readonly SearchResult[]
  /** The keyword the list stands for; a new one scrolls back to the top. */
  readonly keyword: string
  /** The rows are a local stand-in while the answer is pending. */
  readonly busy: boolean
  readonly loader: DescriptionLoader
}): ReactNode {
  const viewport = useRef<HTMLDivElement>(null)
  const descriptions = useSyncExternalStore(loader.subscribe, loader.snapshot)
  // DSH's own lists use this hook the same way; the plugin is not compiled by the React Compiler.
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({
    count: results.length,
    getScrollElement: () => viewport.current,
    estimateSize: () => ROW_ESTIMATE_PX,
    overscan: OVERSCAN_ROWS,
    getItemKey: index => results[index]?.id ?? index,
  })

  useEffect(() => { virtualizer.scrollToOffset(0) }, [virtualizer, keyword])

  // The rows actually on screen (overscan excluded). Reading the items first brings the range up to
  // date with this render's measurements. While a scroll is under way, rows that left the screen
  // are dropped but nothing new starts until it settles.
  const items = virtualizer.getVirtualItems()
  const { range, isScrolling } = virtualizer
  const onScreen = range === null
    ? ''
    : results.slice(range.startIndex, range.endIndex + 1).filter(result => result.installable).map(result => result.id).join('\n')
  useEffect(() => {
    loader.show(onScreen === '' ? [] : onScreen.split('\n'), { defer: isScrolling })
  }, [loader, onScreen, isScrolling])
  // A list that goes away (cleared keyword, failed search) shows no rows.
  useEffect(() => () => { loader.show([]) }, [loader])

  return (
    <div
      ref={viewport}
      data-results-viewport=""
      style={{ maxHeight: 'min(60vh, 480px)', overflowY: 'auto', opacity: busy ? 0.7 : 1, transition: 'opacity 120ms' }}
    >
      <ul
        aria-label={t('resultsLabel')}
        aria-busy={busy}
        style={{ listStyle: 'none', margin: 0, padding: 0, position: 'relative', height: virtualizer.getTotalSize() }}
      >
        {items.map((item) => {
          const result = results[item.index]!
          return (
            <li
              key={item.key}
              aria-label={result.id}
              data-index={item.index}
              ref={virtualizer.measureElement}
              aria-setsize={results.length}
              aria-posinset={item.index + 1}
              style={{
                position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${item.start}px)`,
                display: 'flex', flexDirection: 'column', gap: 2, padding: '8px 0', boxSizing: 'border-box',
                borderBottom: '1px solid color-mix(in srgb, currentColor 12%, transparent)',
              }}
            >
              <ResultRow t={t} result={result} description={descriptions.get(result.id)} retry={loader.retry} action={renderAction?.(result)} />
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/**
 * Render the search box and its results.
 * @param props - translator, Host API, debounce and cache.
 * @returns the search section.
 */
export function SkillSearch({ t, api, debounceMs = 150, cache: cacheProp, renderAction, onListed }: SkillSearchProps): ReactNode {
  const cache = useMemo(() => cacheProp ?? sharedSearchCache(api), [api, cacheProp])
  const loader = useMemo(() => createDescriptionLoader(api), [api])
  useEffect(() => () => { loader.stop() }, [loader])

  const [input, setInput] = useState('')
  const [attempt, setAttempt] = useState(0)
  // The outcome remembers which request (keyword and attempt) produced it; any other request is pending.
  const [settled, setSettled] = useState<{ readonly key: string; readonly outcome: Outcome }>()
  // The last answer on screen, which a pending keyword filters in the meantime.
  const [shown, setShown] = useState<SearchResponse>()
  const keyword = input.trim()
  const searchable = keyword.length >= MIN_QUERY_LENGTH && keyword.length <= MAX_QUERY_LENGTH
  const key = `${attempt}\n${keyword}`
  const retry = useCallback(() => { setAttempt(value => value + 1) }, [])
  const cached = searchable ? cache.get(keyword) : undefined
  const hit = cached !== undefined

  useEffect(() => {
    if (!searchable || hit) return
    const controller = new AbortController()
    const settle = (outcome: Outcome): void => {
      if (controller.signal.aborted) return
      if (outcome.status === 'ready') cache.set(keyword, outcome.response)
      setSettled({ key, outcome })
    }
    const timer = setTimeout(() => {
      // An earlier failure for this keyword is stale once a new request for it starts.
      setSettled(previous => previous?.key === key ? undefined : previous)
      api.call('search', { query: keyword }, controller.signal).then(
        reply => settle(reply.ok ? { status: 'ready', response: reply.value } : { status: 'failed', error: reply.error }),
        (error: unknown) => settle({ status: 'failed', error: toError(error) }),
      )
    }, debounceMs)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [api, cache, key, keyword, searchable, hit, debounceMs])

  // A successful answer comes only from the cache, so an expired one shows as pending again.
  let outcome: Outcome | undefined
  if (hit) outcome = { status: 'ready', response: cached }
  else if (searchable && settled?.key === key && settled.outcome.status === 'failed') outcome = settled.outcome
  const answer = outcome?.status === 'ready' ? outcome.response : undefined

  // Remember the answer on screen during render (React's adjust-state-on-change pattern), not in an effect.
  if (answer !== undefined && answer !== shown) setShown(answer)
  // A cleared box starts over: the next keyword has no earlier rows to stand in.
  else if (keyword === '' && shown !== undefined) setShown(undefined)

  // Each answer from skills.sh (not from the cache) gives failed descriptions another try.
  useEffect(() => {
    if (settled?.outcome.status === 'ready') loader.retryFailures()
  }, [loader, settled])

  // While pending: the earlier rows that match the new keyword. When none do, the rows last
  // shown that way stay (dimmed), so the list never blinks empty and rows already filtered
  // out do not come back.
  const standIn = searchable && outcome === undefined && shown !== undefined && shown.results.length > 0 ? shown : undefined
  const matching = useMemo(() => standIn === undefined ? undefined : filterResults(standIn.results, keyword), [standIn, keyword])
  const [narrowed, setNarrowed] = useState<{ readonly base: SearchResponse; readonly rows: readonly SearchResult[] }>()
  if (standIn !== undefined && matching !== undefined && matching.length > 0 && narrowed?.rows !== matching) {
    setNarrowed({ base: standIn, rows: matching })
  } else if (answer !== undefined && narrowed !== undefined) {
    // A full answer on screen: the next refinement narrows from all of it.
    setNarrowed(undefined)
  }
  let interim: readonly SearchResult[] | undefined
  if (standIn !== undefined && matching !== undefined) {
    interim = matching.length > 0 ? matching : narrowed?.base === standIn ? narrowed.rows : standIn.results
  }

  const rows = answer?.results ?? interim
  useEffect(() => { onListed?.(new Set(rows?.map(row => row.id))) }, [rows, onListed])
  const pending = searchable && outcome === undefined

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
      {keyword === '' && <p style={{ margin: 0, opacity: 0.7 }}>{t('searchHint')}</p>}
      {keyword !== '' && keyword.length < MIN_QUERY_LENGTH && <p style={{ margin: 0, opacity: 0.7 }}>{t('queryTooShort')}</p>}
      {keyword.length > MAX_QUERY_LENGTH && <p style={{ margin: 0, opacity: 0.7 }}>{t('queryTooLong', { max: MAX_QUERY_LENGTH })}</p>}
      {pending && <p role="status" style={{ margin: 0, fontSize: rows === undefined ? undefined : 12, opacity: rows === undefined ? 1 : 0.7 }}>{t('searching')}</p>}
      {outcome?.status === 'failed' && (
        <div role="alert">
          <p style={{ margin: 0 }}>{failureText(t, outcome.error)}</p>
          <button type="button" onClick={retry}>{t('retry')}</button>
        </div>
      )}
      {answer !== undefined && answer.results.length === 0 && (
        <p style={{ margin: 0 }}>{t('noResults', { query: answer.query })}</p>
      )}
      {rows !== undefined && rows.length > 0 && (
        <ResultList t={t} results={rows} keyword={keyword} busy={answer === undefined} loader={loader} renderAction={renderAction} />
      )}
    </section>
  )
}
