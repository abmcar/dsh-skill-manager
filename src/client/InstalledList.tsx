/**
 * The Installed tab: every Managed skill with its Source, install time,
 * skills.sh link and local state, plus uninstall, and reinstall or remove
 * record for a skill that is missing locally. Each row shows its own
 * in-progress and error state; other rows stay usable.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { LocalState, ManagedSkillStatus, RemoteState, RpcError, UninstallRequest, UpdateCheckFailure, UpdateRequest } from '../protocol.ts'
import { skillPageUrl } from '../skill-id.ts'
import type { SkillManagerApi } from './api-client.ts'
import { Button, IconRefreshOutlineRegular, IconSkillOutlineRegular, IconWarningOutlineRegular, StateDot, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import { ConfirmPanel } from './ConfirmPanel.tsx'
import ui from './entry.module.css'
import css from './InstalledList.module.css'
import { ListSkeleton } from './ListSkeleton.tsx'
import { UpdateAllControl } from './UpdateAllControl.tsx'
import type { SkillManagerKey } from './locales.ts'

type Translate = (key: SkillManagerKey, params?: Record<string, string | number>) => string

/** Props of {@link InstalledList}. */
export interface InstalledListProps {
  readonly t: Translate
  readonly api: SkillManagerApi
  /** Called after any change to the Managed skills, so other views can refresh. */
  readonly onChanged: () => void
  /** Told the number of available updates each time the list loads. */
  readonly onUpdateCount?: (count: number) => void
  /** Changes when a check lands elsewhere; the rows reload in place, keeping open confirmations and results. */
  readonly refreshToken?: string | null
  /** Switch to the Discover tab, offered by the empty state. */
  readonly onDiscover?: () => void
}

type Load =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly skills: readonly ManagedSkillStatus[] }
  | { readonly status: 'failed'; readonly message: string }

const toError = (error: unknown): RpcError => ({ code: 'skill-manager/internal', message: error instanceof Error ? error.message : String(error) })

const STATE_KEY: { readonly [S in LocalState]: SkillManagerKey } = {
  unchanged: 'stateUnchanged',
  modified: 'stateModified',
  missing: 'stateMissing',
  unreadable: 'stateUnreadable',
}

const REMOTE_TONE: { readonly [S in Exclude<RemoteState, 'up-to-date'>]: 'info' | 'warning' } = {
  'update-available': 'info',
  'source-gone': 'warning',
}

const REMOTE_KEY: { readonly [S in RemoteState]: SkillManagerKey } = {
  'up-to-date': 'remoteUpToDate',
  'update-available': 'remoteUpdateAvailable',
  'source-gone': 'remoteSourceGone',
}

/** Format an ISO time in the viewer's locale. */
export function formatTime(iso: string): string {
  const date = new Date(iso)
  // A hand-edited Manifest may hold anything; show it as written rather than fail the list.
  return Number.isNaN(date.getTime()) ? iso : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

type Check =
  | { readonly status: 'idle' }
  | { readonly status: 'checking' }
  | { readonly status: 'done'; readonly checkedAt: string; readonly failed: readonly UpdateCheckFailure[] }
  | { readonly status: 'failed'; readonly message: string }

type RowState =
  | { readonly status: 'idle' }
  | { readonly status: 'busy' }
  | { readonly status: 'confirm'; readonly action: 'uninstall' | 'update'; readonly local: LocalState }
  | { readonly status: 'failed'; readonly error: RpcError; readonly retry: () => void }

function InstalledRow({ t, api, entry, onChanged }: {
  readonly t: Translate
  readonly api: SkillManagerApi
  readonly entry: ManagedSkillStatus
  readonly onChanged: () => void
}): ReactNode {
  const { skill, local } = entry
  const [state, setState] = useState<RowState>({ status: 'idle' })
  const mounted = useRef(true)
  const actionArea = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    // Set in setup too: Strict Mode runs setup, cleanup, setup on the same ref.
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const settle = (next: RowState): void => {
    if (mounted.current) setState(next)
  }

  const uninstall = (request: UninstallRequest): void => {
    setState({ status: 'busy' })
    const retry = (): void => { uninstall(request) }
    api.call('uninstall', request).then(
      (reply) => {
        if (!reply.ok) settle({ status: 'failed', error: reply.error, retry })
        // A folder that came back is not removed by Remove record: refresh the row instead.
        else if (reply.value.status === 'confirm' && request.recordOnly === true) {
          settle({ status: 'idle' })
          onChanged()
        } else if (reply.value.status === 'confirm') settle({ status: 'confirm', action: 'uninstall', local: reply.value.local })
        else {
          settle({ status: 'idle' })
          onChanged()
        }
      },
      (error: unknown) => settle({ status: 'failed', error: toError(error), retry }),
    )
  }

  const update = (request: UpdateRequest): void => {
    setState({ status: 'busy' })
    const retry = (): void => { update(request) }
    api.call('update', request).then(
      (reply) => {
        if (!reply.ok) {
          settle({ status: 'failed', error: reply.error, retry })
          // Source gone is now known on the Host; show it on the row.
          if (reply.error.code === 'skills-sh/not-found') onChanged()
        } else if (reply.value.status === 'confirm') settle({ status: 'confirm', action: 'update', local: reply.value.local })
        else {
          settle({ status: 'idle' })
          onChanged()
        }
      },
      (error: unknown) => settle({ status: 'failed', error: toError(error), retry }),
    )
  }

  const reinstall = (): void => {
    setState({ status: 'busy' })
    api.call('install', { id: skill.id }).then(
      (reply) => {
        if (!reply.ok) settle({ status: 'failed', error: reply.error, retry: reinstall })
        // Another skill took the folder meanwhile; the search tab explains and confirms Conflicts.
        else if (reply.value.status === 'confirm' && reply.value.reason === 'conflict') {
          settle({ status: 'failed', error: { code: 'skill-manager/internal', message: t('reinstallBlocked') }, retry: reinstall })
        } else {
          // Installed, or this skill's own folder came back (a reinstall would need confirming): refresh the row.
          settle({ status: 'idle' })
          onChanged()
        }
      },
      (error: unknown) => settle({ status: 'failed', error: toError(error), retry: reinstall }),
    )
  }

  const busy = state.status === 'busy'
  let actions: ReactNode
  if (busy) {
    actions = <Button variant="outline" size="sm" disabled aria-busy="true" icon={<StateDot state="ongoing" />}>{t('working')}</Button>
  } else if (local === 'missing') {
    actions = (
      <>
        <Button variant="outline" size="sm" aria-label={t('reinstallTitle', { name: skill.folder })} onClick={reinstall}>{t('reinstall')}</Button>
        <Button variant="ghost" size="sm" aria-label={t('removeRecordLabel', { name: skill.folder })}
          onClick={() => uninstall({ id: skill.id, confirmed: true, recordOnly: true })}>
          {t('removeRecord')}
        </Button>
      </>
    )
  } else {
    actions = (
      <>
        {entry.remote?.state === 'update-available' && (
          <Button variant="outline" size="sm" aria-label={t('updateLabel', { name: skill.folder })} onClick={() => update({ id: skill.id })}>{t('update')}</Button>
        )}
        <Button variant="outline" size="sm" className={css.danger} aria-label={t('uninstallLabel', { name: skill.folder })} onClick={() => uninstall({ id: skill.id })}>
          {t('uninstall')}
        </Button>
      </>
    )
  }
  const warning = state.status === 'confirm' && state.local !== 'unchanged'
    ? { warning: t(state.local === 'unreadable' ? 'unreadableWarning' : 'modifiedWarning') }
    : {}

  return (
    <li aria-label={skill.id} className={ui.card}>
      <span className={ui.icon} aria-hidden="true"><IconSkillOutlineRegular size={20} /></span>
      <div className={ui.main}>
        <span className={ui.title}>
          <a className={ui.link} href={skillPageUrl(skill.id)} target="_blank" rel="noopener noreferrer">{skill.folder}</a>
          {/* Only states that need attention get a tag; unmodified and up to date are the normal case. */}
          {(local !== 'unchanged' || entry.remote === null || entry.remote.state !== 'up-to-date') && (
            <span className={css.tags}>
              {local !== 'unchanged' && <Tag tone="warning">{t(STATE_KEY[local])}</Tag>}
              {/* No successful check yet (after a Host restart, or a failed check): say so quietly, so it does not read as up to date. */}
              {entry.remote === null && <Tag tone="quiet">{t('remoteUnchecked')}</Tag>}
              {entry.remote !== null && entry.remote.state !== 'up-to-date' && (
                <Tag tone={REMOTE_TONE[entry.remote.state]}>{t(REMOTE_KEY[entry.remote.state])}</Tag>
              )}
            </span>
          )}
        </span>
        <span className={ui.meta}>{t('installedMeta', { source: skill.source, time: formatTime(skill.installedAt) })}</span>
      </div>
      <span ref={actionArea} tabIndex={-1} className={`${ui.end as string} ${css.actions as string}`}>{actions}</span>
      {state.status === 'confirm' && state.action === 'uninstall' && (
        <ConfirmPanel
          title={t('uninstallTitle', { name: skill.folder })}
          message={t('confirmUninstallMessage', { name: skill.folder })}
          {...warning}
          confirmLabel={t('confirmUninstall')}
          danger
          cancelLabel={t('cancel')}
          closeLabel={t('close')}
          returnFocus={() => actionArea.current}
          onConfirm={() => uninstall({ id: skill.id, confirmed: true, ...state.local === 'unchanged' ? {} : { discardEdits: true } })}
          onCancel={() => setState({ status: 'idle' })}
        />
      )}
      {state.status === 'confirm' && state.action === 'update' && (
        <ConfirmPanel
          title={t('updateTitle', { name: skill.folder })}
          message={t('confirmUpdateMessage', { name: skill.folder })}
          {...warning}
          confirmLabel={t('confirmUpdate')}
          danger={state.local !== 'unchanged'}
          cancelLabel={t('cancel')}
          closeLabel={t('close')}
          returnFocus={() => actionArea.current}
          onConfirm={() => update({ id: skill.id, confirmed: true, ...state.local === 'unchanged' ? {} : { discardEdits: true } })}
          onCancel={() => setState({ status: 'idle' })}
        />
      )}
      {state.status === 'failed' && (
        <div className={css.cardFailure}>
          <p role="alert" className={ui.error}>
            <StateDot state="error" />
            {state.error.code === 'skills-sh/not-found' ? t('sourceGone') : t('actionFailed', { message: state.error.message })}
          </p>
          <Button variant="outline" size="sm" aria-label={t('retryLabel', { name: skill.folder })} onClick={state.retry}>{t('retry')}</Button>
        </div>
      )}
    </li>
  )
}

/**
 * Render the Installed tab.
 * @param props - translator, Host API and change listener.
 * @returns the list section.
 */
export function InstalledList({ t, api, onChanged, onUpdateCount, refreshToken, onDiscover }: InstalledListProps): ReactNode {
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  // The latest load owns the list; a newer one, or unmounting, aborts it.
  const loading = useRef<AbortController>(undefined)
  const reload = useCallback(() => {
    loading.current?.abort()
    const controller = new AbortController()
    loading.current = controller
    const settle = (next: Load): void => {
      if (!controller.signal.aborted) setLoad(next)
    }
    api.call('list', undefined, controller.signal).then(
      (reply) => {
        settle(reply.ok ? { status: 'ready', skills: reply.value.skills } : { status: 'failed', message: reply.error.message })
        if (reply.ok && !controller.signal.aborted) onUpdateCount?.(reply.value.skills.filter(entry => entry.remote?.state === 'update-available').length)
      },
      (error: unknown) => settle({ status: 'failed', message: toError(error).message }),
    )
  }, [api, onUpdateCount])

  useEffect(() => {
    reload()
    return () => { loading.current?.abort() }
  }, [reload])

  // A check that landed elsewhere (page open, schedule): reload the rows without remounting them.
  const seenToken = useRef(refreshToken)
  useEffect(() => {
    if (seenToken.current === refreshToken) return
    seenToken.current = refreshToken
    reload()
  }, [refreshToken, reload])

  const [check, setCheck] = useState<Check>({ status: 'idle' })
  const checkUpdates = useCallback(() => {
    setCheck({ status: 'checking' })
    api.call('checkUpdates', undefined).then(
      (reply) => {
        if (!reply.ok) {
          setCheck({ status: 'failed', message: reply.error.message })
          return
        }
        setCheck({ status: 'done', checkedAt: reply.value.checkedAt, failed: reply.value.failed })
        // A fresh load, under the list's own ordering guard, so it never undoes a newer change.
        reload()
      },
      (error: unknown) => setCheck({ status: 'failed', message: toError(error).message }),
    )
  }, [api, reload])

  const changed = useCallback(() => {
    reload()
    onChanged()
  }, [reload, onChanged])

  const checking = check.status === 'checking'
  return (
    <section aria-label={t('installedTitle')} className={css.section}>
      <div className={css.toolbar}>
        <Button variant="ghost" size="sm" disabled={checking} aria-busy={checking}
          icon={checking ? <StateDot state="ongoing" /> : <IconRefreshOutlineRegular size={14} />} onClick={checkUpdates}>
          {checking ? t('checking') : t('checkUpdates')}
        </Button>
        {check.status === 'done' && <span className={ui.meta}>{t('lastChecked', { time: formatTime(check.checkedAt) })}</span>}
        {load.status === 'ready' && <UpdateAllControl t={t} api={api} skills={load.skills} onChanged={changed} />}
      </div>
      {check.status === 'failed' && (
        <div className={ui.failure}>
          <p role="alert" className={ui.error}><StateDot state="error" />{t('checkFailed', { message: check.message })}</p>
          <Button variant="outline" size="sm" onClick={checkUpdates}>{t('retry')}</Button>
        </div>
      )}
      {check.status === 'done' && check.failed.length > 0 && (
        <div role="alert" className={css.notice}>
          <IconWarningOutlineRegular size={14} aria-hidden="true" />
          <div className={css.noticeBody}>
            <span>{t('checkPartlyFailed', { count: check.failed.length })}</span>
            <ul>{check.failed.map(entry => <li key={entry.id}><span className={css.mono}>{entry.id}</span>: {entry.message}</li>)}</ul>
            <Button variant="outline" size="sm" onClick={checkUpdates}>{t('retry')}</Button>
          </div>
        </div>
      )}
      {load.status === 'loading' && <ListSkeleton label={t('loading')} />}
      {load.status === 'failed' && (
        <div className={ui.failure}>
          <p role="alert" className={ui.error}><StateDot state="error" />{t('installedLoadFailed', { message: load.message })}</p>
          <Button variant="outline" size="sm" onClick={reload}>{t('retry')}</Button>
        </div>
      )}
      {load.status === 'ready' && load.skills.length === 0 && (
        <div className={css.empty}>
          <span className={ui.icon} aria-hidden="true"><IconSkillOutlineRegular size={22} /></span>
          <p className={css.emptyTitle}>{t('installedEmptyTitle')}</p>
          <p className={ui.muted}>{t('installedEmpty')}</p>
          {onDiscover !== undefined && <Button variant="primary" size="sm" onClick={onDiscover}>{t('goDiscover')}</Button>}
        </div>
      )}
      {load.status === 'ready' && load.skills.length > 0 && (
        <ul role="list" aria-label={t('installedTitle')} className={ui.list}>
          {load.skills.map(entry => <InstalledRow key={entry.skill.id} t={t} api={api} entry={entry} onChanged={changed} />)}
        </ul>
      )}
    </section>
  )
}
