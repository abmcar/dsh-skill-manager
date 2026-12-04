/**
 * Update all: one confirmation listing every skill with an update (Locally
 * modified ones flagged), then the Host updates them one by one and this shows
 * a per-skill summary, with retry for each skill that failed.
 */
import { useRef, useState, type ReactNode } from 'react'
import type { LocalState, ManagedSkillStatus, RpcError, UpdateAllOutcome } from '../protocol.ts'
import type { SkillManagerApi } from './api-client.ts'
import { ConfirmPanel, ROW_BUTTON } from './ConfirmPanel.tsx'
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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {(available > 0 || busy || state.status === 'confirm') && (
        <span ref={opener} tabIndex={-1}>
          <button type="button" style={ROW_BUTTON} disabled={busy} aria-busy={busy} onClick={plan}>
            {busy ? t('updatingAll') : t('updateAll', { count: available })}
          </button>
        </span>
      )}
      {state.status === 'confirm' && (
        <ConfirmPanel
          title={t('updateAllTitle')}
          message={t('confirmUpdateAllMessage', { count: state.skills.length })}
          confirmLabel={t('confirmUpdate')}
          cancelLabel={t('cancel')}
          closeLabel={t('close')}
          danger={state.skills.some(entry => isEdited(entry.local))}
          returnFocus={() => opener.current}
          onConfirm={() => run(state.skills)}
          onCancel={() => setState({ status: 'idle' })}
        >
          <ul style={{ margin: '0 0 6px', paddingLeft: 16 }}>
            {state.skills.map(entry => (
              <li key={entry.id}>
                {entry.id}
                {isEdited(entry.local) && <strong>{` (${t(entry.local === 'unreadable' ? 'stateUnreadable' : 'stateModified')})`}</strong>}
              </li>
            ))}
          </ul>
          {state.skills.some(entry => isEdited(entry.local)) && <p style={{ margin: '0 0 6px' }}>{t('updateAllEditsWarning')}</p>}
        </ConfirmPanel>
      )}
      {state.status === 'failed' && (
        <div role="alert" style={{ fontSize: 12 }}>
          {t('actionFailed', { message: state.error.message })}{' '}
          <button type="button" style={ROW_BUTTON} onClick={plan}>{t('retry')}</button>
        </div>
      )}
      {state.status === 'done' && (
        <div role="status" aria-label={t('updateAllSummaryTitle')} style={{ fontSize: 12, padding: 8, border: '1px solid color-mix(in srgb, currentColor 25%, transparent)', borderRadius: 6 }}>
          <p style={{ margin: '0 0 4px' }}>
            {t('updateAllSummary', {
              updated: state.results.filter(entry => entry.outcome === 'updated').length,
              failed: state.results.filter(entry => entry.outcome !== 'updated').length,
            })}
          </p>
          <ul style={{ margin: 0, paddingLeft: 16 }}>
            {state.results.map(entry => (
              <li key={entry.id}>
                {entry.id}: {entry.outcome === 'updated' && t('updateAllUpdated')}
                {entry.outcome === 'confirm' && t('updateAllEdited')}
                {entry.outcome === 'failed' && retrying.has(entry.id) && (
                  <button type="button" style={ROW_BUTTON} disabled aria-busy="true">{t('working')}</button>
                )}
                {entry.outcome === 'failed' && !retrying.has(entry.id) && (
                  <>
                    {entry.code === 'skills-sh/not-found' ? t('sourceGone') : t('actionFailed', { message: entry.message })}{' '}
                    <button type="button" style={ROW_BUTTON} onClick={() => retry(entry.id)}>{t('retry')}</button>
                  </>
                )}
              </li>
            ))}
          </ul>
          <button type="button" style={{ ...ROW_BUTTON, marginTop: 4 }} onClick={() => setState({ status: 'idle' })}>{t('close')}</button>
        </div>
      )}
    </div>
  )
}
