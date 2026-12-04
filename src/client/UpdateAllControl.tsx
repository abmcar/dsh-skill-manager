/**
 * Update all: one confirmation listing every skill with an update (Locally
 * modified ones flagged), then the Host updates them one by one and this shows
 * a per-skill summary, with retry for each skill that failed.
 */
import { useRef, useState, type ReactNode } from 'react'
import type { LocalState, ManagedSkillStatus, RpcError, UpdateAllOutcome } from '../protocol.ts'
import type { SkillManagerApi } from './api-client.ts'
import { Button, StateDot, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import { ConfirmPanel } from './ConfirmPanel.tsx'
import ui from './entry.module.css'
import css from './InstalledList.module.css'
import type { SkillManagerKey } from './locales.ts'

type Translate = (key: SkillManagerKey, params?: Record<string, string | number>) => string

/** Props of {@link UpdateAllControl}. */
export interface UpdateAllControlProps {
  readonly t: Translate
  readonly api: SkillManagerApi
  /** The Installed list as currently shown. */
  readonly skills: readonly ManagedSkillStatus[]
  /** Called after any skill changed. */
  readonly onChanged: () => void
}

type Planned = ReadonlyArray<{ readonly id: string; readonly local: LocalState }>

type State =
  | { readonly status: 'idle' }
  | { readonly status: 'busy' }
  | { readonly status: 'confirm'; readonly skills: Planned }
  | { readonly status: 'done'; readonly results: readonly UpdateAllOutcome[]; readonly discard: readonly string[] }
  | { readonly status: 'failed'; readonly error: RpcError }

const toError = (error: unknown): RpcError => ({ code: 'skill-manager/internal', message: error instanceof Error ? error.message : String(error) })
const isEdited = (local: LocalState): boolean => local === 'modified' || local === 'unreadable'

/**
 * Render the Update all button, its confirmation and its summary.
 * @param props - translator, Host API, current list and change listener.
 * @returns nothing while no update is available and no run is in progress.
 */
export function UpdateAllControl({ t, api, skills, onChanged }: UpdateAllControlProps): ReactNode {
  const [state, setState] = useState<State>({ status: 'idle' })
  const opener = useRef<HTMLSpanElement>(null)
  // Skills whose retry is in flight: their Retry stays disabled, so one click is one update.
  const [retrying, setRetrying] = useState<ReadonlySet<string>>(new Set())
  const available = skills.filter(entry => entry.remote?.state === 'update-available').length

  const plan = (): void => {
    setState({ status: 'busy' })
    api.call('updateAll', {}).then(
      (reply) => {
        if (!reply.ok) setState({ status: 'failed', error: reply.error })
        else if (reply.value.status === 'confirm' && reply.value.skills.length > 0) setState({ status: 'confirm', skills: reply.value.skills })
        else {
          setState({ status: 'idle' })
          onChanged()
        }
      },
      (error: unknown) => setState({ status: 'failed', error: toError(error) }),
    )
  }

  const run = (planned: Planned): void => {
    const discard = planned.filter(entry => isEdited(entry.local)).map(entry => entry.id)
    setState({ status: 'busy' })
    api.call('updateAll', { confirmed: true, ids: planned.map(entry => entry.id), discardEdits: discard }).then(
      (reply) => {
        if (!reply.ok) setState({ status: 'failed', error: reply.error })
        else if (reply.value.status === 'done') setState({ status: 'done', results: reply.value.results, discard })
        onChanged()
      },
      (error: unknown) => setState({ status: 'failed', error: toError(error) }),
    )
  }

  /** Retry one failed skill with the confirmation already given for it. */
  const retry = (id: string): void => {
    if (state.status !== 'done') return
    const { discard } = state
    const replace = (outcome: UpdateAllOutcome): void => {
      setState(current => current.status === 'done'
        ? { ...current, results: current.results.map(entry => entry.id === id ? outcome : entry) }
        : current)
    }
    if (retrying.has(id)) return
    setRetrying(current => new Set(current).add(id))
    const done = (): void => {
      setRetrying((current) => {
        const next = new Set(current)
        next.delete(id)
        return next
      })
    }
    api.call('update', { id, confirmed: true, ...discard.includes(id) ? { discardEdits: true } : {} }).then(
      (reply) => {
        if (!reply.ok) replace({ id, outcome: 'failed', code: reply.error.code, message: reply.error.message })
        else replace(reply.value.status === 'updated' ? { id, outcome: 'updated' } : { id, outcome: 'confirm', local: reply.value.local })
        done()
        onChanged()
      },
      (error: unknown) => {
        replace({ id, outcome: 'failed', ...toError(error) })
        done()
      },
    )
  }

  if (state.status === 'idle' && available === 0) return null
  const busy = state.status === 'busy'

  const edited = state.status === 'confirm' && state.skills.some(entry => isEdited(entry.local))
  return (
    <>
      {(available > 0 || busy || state.status === 'confirm') && (
        <span ref={opener} tabIndex={-1} className={css.updateAll}>
          <Button variant="primary" size="sm" disabled={busy} aria-busy={busy} {...busy ? { icon: <StateDot state="ongoing" /> } : {}} onClick={plan}>
            {busy ? t('updatingAll') : t('updateAll', { count: available })}
          </Button>
        </span>
      )}
      {state.status === 'confirm' && (
        <ConfirmPanel
          title={t('updateAllTitle', { count: state.skills.length })}
          message={t('confirmUpdateAllMessage')}
          confirmLabel={t('confirmUpdate')}
          cancelLabel={t('cancel')}
          closeLabel={t('close')}
          danger={edited}
          returnFocus={() => opener.current}
          onConfirm={() => run(state.skills)}
          onCancel={() => setState({ status: 'idle' })}
          {...edited ? { warning: t('updateAllEditsWarning') } : {}}
        >
          <ul role="list" className={css.plan} aria-label={t('updateAllPlanLabel')}>
            {state.skills.map(entry => (
              <li key={entry.id}>
                <span className={css.mono}>{entry.id}</span>
                {isEdited(entry.local) && <Tag tone="warning">{t(entry.local === 'unreadable' ? 'stateUnreadable' : 'stateModified')}</Tag>}
              </li>
            ))}
          </ul>
        </ConfirmPanel>
      )}
      {state.status === 'failed' && (
        <div className={`${ui.failure as string} ${css.fullRow as string}`}>
          <p role="alert" className={ui.error}><StateDot state="error" />{t('actionFailed', { message: state.error.message })}</p>
          <Button variant="outline" size="sm" onClick={plan}>{t('retry')}</Button>
        </div>
      )}
      {state.status === 'done' && (
        <div role="status" aria-label={t('updateAllSummaryTitle')} className={`${css.summary as string} ${css.fullRow as string}`}>
          <p className={css.summaryHead}>
            {t('updateAllSummary', {
              updated: state.results.filter(entry => entry.outcome === 'updated').length,
              failed: state.results.filter(entry => entry.outcome !== 'updated').length,
            })}
            <Button variant="ghost" size="sm" onClick={() => setState({ status: 'idle' })}>{t('close')}</Button>
          </p>
          <ul role="list" className={css.results}>
            {state.results.map(entry => (
              <li key={entry.id}>
                <StateDot state={entry.outcome === 'updated' ? 'done' : retrying.has(entry.id) ? 'ongoing' : entry.outcome === 'confirm' ? 'warning' : 'error'} />
                <span className={css.mono}>{entry.id}</span>
                <span className={css.resultText}>
                  {entry.outcome === 'updated' && t('updateAllUpdated')}
                  {entry.outcome === 'confirm' && t('updateAllEdited')}
                  {entry.outcome === 'failed' && !retrying.has(entry.id) && (entry.code === 'skills-sh/not-found' ? t('sourceGone') : t('actionFailed', { message: entry.message }))}
                </span>
                {entry.outcome === 'failed' && retrying.has(entry.id) && (
                  <Button variant="ghost" size="sm" disabled aria-busy="true">{t('working')}</Button>
                )}
                {entry.outcome === 'failed' && !retrying.has(entry.id) && (
                  <Button variant="outline" size="sm" aria-label={t('retryLabel', { name: entry.id })} onClick={() => retry(entry.id)}>{t('retry')}</Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}
