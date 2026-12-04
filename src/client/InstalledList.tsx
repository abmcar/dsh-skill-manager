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
import { ConfirmPanel, ROW_BUTTON } from './ConfirmPanel.tsx'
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
    actions = <button type="button" style={ROW_BUTTON} disabled aria-busy="true">{t('working')}</button>
  } else if (local === 'missing') {
    actions = (
      <>
        <button type="button" style={ROW_BUTTON} onClick={reinstall}>{t('reinstall')}</button>
        <button type="button" style={ROW_BUTTON} onClick={() => uninstall({ id: skill.id, confirmed: true, recordOnly: true })}>{t('removeRecord')}</button>
      </>
    )
  } else {
    actions = (
      <>
        {entry.remote?.state === 'update-available' && (
          <button type="button" style={ROW_BUTTON} onClick={() => update({ id: skill.id })}>{t('update')}</button>
        )}
        <button type="button" style={ROW_BUTTON} onClick={() => uninstall({ id: skill.id })}>{t('uninstall')}</button>
      </>
    )
  }
  const warning = state.status === 'confirm' && state.local !== 'unchanged'
    ? ` ${t(state.local === 'unreadable' ? 'unreadableWarning' : 'modifiedWarning')}`
    : ''

  return (
    <li aria-label={skill.id} style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '8px 0', borderBottom: '1px solid color-mix(in srgb, currentColor 12%, transparent)' }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <a href={skillPageUrl(skill.id)} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 600 }}>{skill.folder}</a>
        <span style={{ opacity: 0.7, fontSize: 12 }}>{skill.source}</span>
        {/* Unmodified is the normal case; only deviations are labelled. */}
        {local !== 'unchanged' && <span style={{ fontSize: 12, color: 'var(--color-warning, inherit)' }}>{t(STATE_KEY[local])}</span>}
        {entry.remote !== null && (
          <span style={{ fontSize: 12, opacity: entry.remote.state === 'up-to-date' ? 0.7 : 1 }}>{t(REMOTE_KEY[entry.remote.state])}</span>
        )}
        <span style={{ opacity: 0.7, fontSize: 12, marginLeft: 'auto' }}>{t('installedAt', { time: formatTime(skill.installedAt) })}</span>
        <span ref={actionArea} tabIndex={-1} style={{ display: 'inline-flex', gap: 6 }}>{actions}</span>
      </div>
      {state.status === 'confirm' && state.action === 'uninstall' && (
        <ConfirmPanel
          title={t('uninstallTitle')}
          message={`${t('confirmUninstallMessage', { name: skill.folder })}${warning}`}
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
          title={t('updateTitle')}
          message={`${t('confirmUpdateMessage', { name: skill.folder })}${warning}`}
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
        <div role="alert" style={{ fontSize: 12 }}>
          {state.error.code === 'skills-sh/not-found' ? t('sourceGone') : t('actionFailed', { message: state.error.message })}{' '}
          <button type="button" style={ROW_BUTTON} onClick={state.retry}>{t('retry')}</button>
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
export function InstalledList({ t, api, onChanged, onUpdateCount, refreshToken }: InstalledListProps): ReactNode {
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

  return (
    <section aria-label={t('installedTitle')} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" style={ROW_BUTTON} disabled={check.status === 'checking'} aria-busy={check.status === 'checking'} onClick={checkUpdates}>
          {check.status === 'checking' ? t('checking') : t('checkUpdates')}
        </button>
        {check.status === 'done' && <span style={{ fontSize: 12, opacity: 0.7 }}>{t('lastChecked', { time: formatTime(check.checkedAt) })}</span>}
      </div>
      {load.status === 'ready' && <UpdateAllControl t={t} api={api} skills={load.skills} onChanged={changed} />}
      {check.status === 'failed' && (
        <div role="alert" style={{ fontSize: 12 }}>
          {t('checkFailed', { message: check.message })}{' '}
          <button type="button" style={ROW_BUTTON} onClick={checkUpdates}>{t('retry')}</button>
        </div>
      )}
      {check.status === 'done' && check.failed.length > 0 && (
        <div role="alert" style={{ fontSize: 12 }}>
          {t('checkPartlyFailed', { count: check.failed.length })}{' '}
          <button type="button" style={ROW_BUTTON} onClick={checkUpdates}>{t('retry')}</button>
          <ul style={{ margin: '4px 0 0', paddingLeft: 16 }}>
            {check.failed.map(entry => <li key={entry.id}>{entry.id}: {entry.message}</li>)}
          </ul>
        </div>
      )}
      {load.status === 'loading' && <p role="status" style={{ margin: 0 }}>{t('loading')}</p>}
      {load.status === 'failed' && (
        <div role="alert">
          <p style={{ margin: 0 }}>{t('installedLoadFailed', { message: load.message })}</p>
          <button type="button" onClick={reload}>{t('retry')}</button>
        </div>
      )}
      {load.status === 'ready' && load.skills.length === 0 && <p style={{ margin: 0, opacity: 0.7 }}>{t('installedEmpty')}</p>}
      {load.status === 'ready' && load.skills.length > 0 && (
        <ul aria-label={t('installedTitle')} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {load.skills.map(entry => <InstalledRow key={entry.skill.id} t={t} api={api} entry={entry} onChanged={changed} />)}
        </ul>
      )}
    </section>
  )
}
