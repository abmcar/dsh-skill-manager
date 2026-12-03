/** The Skill Manager page inside the DSH Settings panel. */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { ManagedSkill, SearchResult, SkillManagerInfo } from '../protocol.ts'
import { InstallAction, createInstallStore } from './InstallAction.tsx'
import { InstalledList } from './InstalledList.tsx'
import type { SkillManagerKey } from './locales.ts'
import type { SkillManagerApi } from './api-client.ts'
import { SkillSearch } from './SkillSearch.tsx'
import type { UpdateBadge } from './update-badge.ts'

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

  const [tab, setTab] = useState<'search' | 'installed'>('search')
  const tabStyle = (active: boolean) => ({
    padding: '4px 12px', font: 'inherit', fontSize: 13, background: 'none', border: 'none', cursor: 'pointer', color: 'inherit',
    borderBottom: active ? '2px solid currentColor' : '2px solid transparent', opacity: active ? 1 : 0.7,
  })

  const state = result?.attempt === attempt ? result.outcome : { status: 'loading' as const }

  return (
    <section aria-labelledby="skill-manager-title" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <h2 id="skill-manager-title" style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{t('title')}</h2>
      {state.status === 'loading' && <p role="status">{t('loading')}</p>}
      {state.status === 'ready' && (
        <dl style={{ margin: 0 }}>
          <dt style={{ opacity: 0.7, fontSize: 12 }}>{t('skillDirLabel')}</dt>
          <dd style={{ margin: 0 }}><code data-testid="skill-dir">{state.info.skillDir}</code></dd>
        </dl>
      )}
      {state.status === 'ready' && state.info.mirrorError !== undefined && (
        <p role="alert" style={{ margin: 0, fontSize: 12 }}>{t('mirrorInvalid', { message: state.info.mirrorError })}</p>
      )}
      {state.status === 'failed' && (
        <div role="alert">
          <p style={{ margin: 0 }}>{t('loadFailed', { message: state.message })}</p>
          <button type="button" onClick={retry}>{t('retry')}</button>
        </div>
      )}
      <div role="tablist" aria-label={t('title')} style={{ display: 'flex', gap: 4, borderBottom: '1px solid color-mix(in srgb, currentColor 12%, transparent)' }}>
        <button type="button" role="tab" id="skill-manager-tab-search" aria-controls="skill-manager-panel-search" aria-selected={tab === 'search'} style={tabStyle(tab === 'search')} onClick={() => setTab('search')}>{t('tabSearch')}</button>
        <button type="button" role="tab" id="skill-manager-tab-installed" aria-controls="skill-manager-panel-installed" aria-selected={tab === 'installed'} style={tabStyle(tab === 'installed')} onClick={() => setTab('installed')}>{updateCount > 0 ? t('tabInstalledCount', { count: updateCount }) : t('tabInstalled')}</button>
      </div>
      {/* The search tab stays mounted, so its keyword and results survive a tab switch. */}
      <div role="tabpanel" id="skill-manager-panel-search" aria-labelledby="skill-manager-tab-search" hidden={tab !== 'search'}>
        <SkillSearch t={t} api={api} renderAction={renderAction} />
      </div>
      {tab === 'installed' && (
        <div role="tabpanel" id="skill-manager-panel-installed" aria-labelledby="skill-manager-tab-installed">
          {/* Remounted after every install (from either tab), so it never shows a stale Manifest. */}
          <InstalledList key={managed.version} t={t} api={api} onChanged={managed.reload} onUpdateCount={badge.set} refreshToken={lastCheckedAt} />
        </div>
      )}
    </section>
  )
}
