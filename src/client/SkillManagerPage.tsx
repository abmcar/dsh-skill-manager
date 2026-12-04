/** The Skill Manager page inside the DSH Settings panel. */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react'
import { Button, IconWarningOutlineRegular, StateDot } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ManagedSkill, SearchResult, SkillManagerInfo } from '../protocol.ts'
import { InstallAction, InstallConfirmations, createInstallStore } from './InstallAction.tsx'
import { InstalledList } from './InstalledList.tsx'
import type { SkillManagerKey } from './locales.ts'
import type { SkillManagerApi } from './api-client.ts'
import { SkillSearch } from './SkillSearch.tsx'
import type { UpdateBadge } from './update-badge.ts'
import css from './SkillManagerPage.module.css'

type Tab = 'search' | 'installed'
const TABS: readonly Tab[] = ['search', 'installed']

/** Props the page needs; the Settings slot supplies `t`, the registration supplies `api`. */
export interface SkillManagerPageProps {
  readonly t: (key: SkillManagerKey, params?: Record<string, string | number>) => string
  readonly api: SkillManagerApi
  /** Shared update count (nav badge); optional so the page also works alone. */
  readonly badge?: UpdateBadge
}

/**
 * The Skill IDs of every Managed skill, from the Manifest. An install marks its
 * skill at once and then reloads the list, since a Conflict may have displaced
 * another Managed skill. A failed load keeps the last known set: markers are a
 * convenience, and the Host still asks before any overwrite.
 */
function useManagedIds(api: SkillManagerApi): {
  readonly ids: ReadonlySet<string>
  readonly installed: (skill: ManagedSkill) => void
  readonly reload: () => void
  /** Bumped on every committed install, so other views can refresh. */
  readonly version: number
} {
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set())
  // The latest load owns the set; starting another, or unmounting, aborts it.
  const loading = useRef<AbortController>(undefined)
  const load = useCallback(() => {
    loading.current?.abort()
    const controller = new AbortController()
    loading.current = controller
    api.call('managed', undefined, controller.signal).then(
      (reply) => {
        if (reply.ok && !controller.signal.aborted) setIds(new Set(reply.value.skills.map(skill => skill.id)))
      },
      () => {},
    )
  }, [api])
  useEffect(() => {
    load()
    return () => { loading.current?.abort() }
  }, [load])
  const [version, setVersion] = useState(0)
  const installed = useCallback((skill: ManagedSkill) => {
    setIds(previous => new Set(previous).add(skill.id))
    setVersion(value => value + 1)
    load()
  }, [load])
  return { ids, installed, reload: load, version }
}

type Outcome =
  | { readonly status: 'ready'; readonly info: SkillManagerInfo }
  | { readonly status: 'failed'; readonly message: string }

/** How often the page re-reads the Host while a background check it started is running. */
export const CHECK_POLL_MS = 2000

const NO_BADGE: UpdateBadge = { count: () => 0, lastCheckedAt: () => null, subscribe: () => () => {}, set: () => {}, refresh: async () => undefined }

/**
 * Render the page: the DSH skill directory read from the Host, then the Search
 * and Installed tabs.
 * @param props - translator, Host API and the shared update badge.
 * @returns the page content.
 */
export function SkillManagerPage({ t, api, badge = NO_BADGE }: SkillManagerPageProps): ReactNode {
  const [attempt, setAttempt] = useState(0)
  // The outcome remembers which attempt produced it; a newer attempt shows as loading.
  const [result, setResult] = useState<{ readonly attempt: number; readonly outcome: Outcome }>()
  const retry = useCallback(() => { setAttempt(value => value + 1) }, [])

  useEffect(() => {
    const controller = new AbortController()
    const settle = (outcome: Outcome): void => {
      if (!controller.signal.aborted) setResult({ attempt, outcome })
    }
    api.call('info', undefined, controller.signal).then(
      value => settle(value.ok
        ? { status: 'ready', info: value.value }
        : { status: 'failed', message: value.error.message }),
      (error: unknown) => settle({ status: 'failed', message: error instanceof Error ? error.message : String(error) }),
    )
    return () => { controller.abort() }
  }, [api, attempt])

  const managed = useManagedIds(api)
  const updateCount = useSyncExternalStore(badge.subscribe, badge.count)
  // Opening the page re-checks if the Host's last check is over an hour old. The check runs in the
  // background and is polled until it ends; any check that lands (this one, or a scheduled one seen
  // by the nav icon's poll) reloads the Installed rows in place. Nothing pops up.
  const lastCheckedAt = useSyncExternalStore(badge.subscribe, badge.lastCheckedAt)
  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = (refresh: boolean): void => {
      void badge.refresh(refresh).then((checking) => {
        if (!stopped && checking === true) timer = setTimeout(() => poll(false), CHECK_POLL_MS)
      })
    }
    poll(true)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [badge])
  // Install controls keep their state here, so it survives their row scrolling out of the virtual list.
  const [installs] = useState(createInstallStore)
  // Depend on the stable parts, not the hook's fresh result object, so rows re-render only when the set changes.
  const { ids: managedIds, installed: onInstalled } = managed
  const renderAction = useCallback((row: SearchResult) => (
    <InstallAction t={t} api={api} result={row} managed={managedIds.has(row.id)} onInstalled={onInstalled} store={installs} />
  ), [t, api, managedIds, onInstalled, installs])

  const [tab, setTab] = useState<Tab>('search')
  const searchPanel = useRef<HTMLDivElement>(null)
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({})
  // DSH's tab keyboard pattern (as on the Plugins page): arrows wrap, Home/End jump, focus follows selection.
  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, current: Tab): void => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const index = TABS.indexOf(current)
    let next: Tab
    switch (event.key) {
      case 'ArrowRight': next = TABS[(index + 1) % TABS.length] as Tab; break
      case 'ArrowLeft': next = TABS[(index - 1 + TABS.length) % TABS.length] as Tab; break
      case 'Home': next = TABS[0] as Tab; break
      case 'End': next = TABS[TABS.length - 1] as Tab; break
      default: return
    }
    event.preventDefault()
    setTab(next)
    tabRefs.current[next]?.focus()
  }
  const tabProps = (id: Tab) => ({
    ref: (element: HTMLButtonElement | null) => { tabRefs.current[id] = element },
    type: 'button' as const,
    role: 'tab',
    id: `skill-manager-tab-${id}`,
    className: css.tab,
    'aria-controls': `skill-manager-panel-${id}`,
    'aria-selected': tab === id,
    tabIndex: tab === id ? 0 : -1,
    onClick: () => { setTab(id) },
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => { onTabKeyDown(event, id) },
  })

  const state = result?.attempt === attempt ? result.outcome : { status: 'loading' as const }

  return (
    <section aria-labelledby="skill-manager-title" className={css.section}>
      <h2 id="skill-manager-title" className={css.heading}>{t('title')}</h2>
      <p className={css.intro}>{t('intro')}</p>
      {state.status === 'loading' && <p role="status" className={css.muted}>{t('loading')}</p>}
      {state.status === 'ready' && (
        <dl className={css.facts}>
          <div className={css.fact}>
            <dt>{t('skillDirLabel')}</dt>
            <dd><code data-testid="skill-dir">{state.info.skillDir}</code></dd>
          </div>
        </dl>
      )}
      {state.status === 'ready' && state.info.mirrorError !== undefined && (
        <p role="alert" className={css.notice}>
          <IconWarningOutlineRegular size={14} aria-hidden="true" />
          <span>{t('mirrorInvalid', { message: state.info.mirrorError })}</span>
        </p>
      )}
      {state.status === 'failed' && (
        <div className={css.failure}>
          <p role="alert" className={css.error}><StateDot state="error" />{t('loadFailed', { message: state.message })}</p>
          <Button variant="outline" size="sm" onClick={retry}>{t('retry')}</Button>
        </div>
      )}
      <div role="tablist" aria-label={t('tabsLabel')} className={css.tabs}>
        <button {...tabProps('search')}>{t('tabSearch')}</button>
        <button {...tabProps('installed')} {...updateCount > 0 ? { 'aria-label': t('tabInstalledCount', { count: updateCount }) } : {}}>
          {t('tabInstalled')}
          {updateCount > 0 && <span className={css.count} aria-hidden="true">{updateCount}</span>}
        </button>
      </div>
      {/* The search tab stays mounted, so its keyword and results survive a tab switch. */}
      <div ref={searchPanel} role="tabpanel" id="skill-manager-panel-search" aria-labelledby="skill-manager-tab-search" className={css.panel} hidden={tab !== 'search'}>
        <SkillSearch t={t} api={api} renderAction={renderAction} onListed={installs.retain} />
        {/* Only while Discover shows: a reply that lands on the Installed tab waits for the user's return. */}
        {tab === 'search' && (
          <InstallConfirmations t={t} api={api} store={installs} onInstalled={onInstalled}
            fallbackFocus={() => searchPanel.current?.querySelector<HTMLElement>('input[type="search"]')} />
        )}
      </div>
      {tab === 'installed' && (
        <div role="tabpanel" id="skill-manager-panel-installed" aria-labelledby="skill-manager-tab-installed" className={css.panel}>
          {/* Remounted after every install (from either tab), so it never shows a stale Manifest. */}
          <InstalledList key={managed.version} t={t} api={api} onChanged={managed.reload} onUpdateCount={badge.set} refreshToken={lastCheckedAt}
            onDiscover={() => { setTab('search'); tabRefs.current.search?.focus() }} />
        </div>
      )}
    </section>
  )
}
