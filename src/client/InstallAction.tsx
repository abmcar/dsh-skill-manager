/**
 * Install control for one search result: the Install button, its in-progress
 * state, the reinstall and Conflict confirmations, the installed marker and
 * in-place failures. The Host never overwrites without the intent this
 * control sends after the user confirms.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { InstallConfirmation, InstallRequest, ManagedSkill, OverwriteIntent, RpcError, SearchResult } from '../protocol.ts'
import type { SkillManagerApi } from './api-client.ts'
import { ConfirmPanel, ROW_BUTTON } from './ConfirmPanel.tsx'
import type { SkillManagerKey } from './locales.ts'
import css from './InstallAction.module.css'

/** Props of {@link InstallAction}. */
export interface InstallActionProps {
  readonly t: (key: SkillManagerKey, params?: Record<string, string | number>) => string
  readonly api: SkillManagerApi
  readonly result: SearchResult
  /** Whether the result is already a Managed skill. */
  readonly managed: boolean
  /** Called with the Manifest record after a successful install. */
  readonly onInstalled: (skill: ManagedSkill) => void
  /**
   * Where the control keeps its state, keyed by Skill ID. A list that unmounts rows (the
   * virtual result list) passes one shared store, so an install under way, a confirmation
   * or a failure survives the row scrolling out of view. Defaults to the control's own.
   */
  readonly store?: InstallStore
}

/** State of one result's install control. */
export type InstallState =
  | { readonly status: 'idle' }
  | { readonly status: 'installing' }
  | { readonly status: 'confirm'; readonly confirmation: InstallConfirmation }
  | { readonly status: 'failed'; readonly error: RpcError; readonly request: InstallRequest }

type State = InstallState

const IDLE: InstallState = { status: 'idle' }

/** Install control states by Skill ID, shaped for `useSyncExternalStore`. */
export interface InstallStore {
  subscribe(listener: () => void): () => void
  /** @returns every non-idle row's state; a new map after each change. */
  snapshot(): ReadonlyMap<string, InstallState>
  /** Set a row's state, superseding any call under way for it. */
  set(id: string, state: InstallState): void
  /**
   * Start a call for a row. @returns its settler, which does nothing once a newer call or `set` took over.
   * A confirmation for a Skill ID with no row on screen is withdrawn (settles idle), as if cancelled.
   */
  begin(id: string): (state: InstallState) => void
  /**
   * Register a row on screen for a Skill ID (the virtual list may mount and unmount it many times).
   * @returns the detach call; when the last row goes, an open confirmation for it is withdrawn.
   */
  attach(id: string): () => void
}

/** Create an empty {@link InstallStore}. */
export function createInstallStore(): InstallStore {
  let states: ReadonlyMap<string, InstallState> = new Map()
  const tokens = new Map<string, symbol>()
  const rows = new Map<string, number>()
  const listeners = new Set<() => void>()
  const write = (id: string, state: InstallState): void => {
    const next = new Map(states)
    if (state.status === 'idle') next.delete(id)
    else next.set(id, state)
    states = next
    for (const listener of listeners) listener()
  }
  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    snapshot: () => states,
    set(id, state) {
      tokens.delete(id)
      write(id, state)
    },
    begin(id) {
      const token = Symbol(id)
      tokens.set(id, token)
      write(id, { status: 'installing' })
      return (state) => {
        if (tokens.get(id) !== token) return
        tokens.delete(id)
        write(id, state.status === 'confirm' && !rows.has(id) ? { status: 'idle' } : state)
      }
    },
    attach(id) {
      rows.set(id, (rows.get(id) ?? 0) + 1)
      return () => {
        const left = (rows.get(id) ?? 1) - 1
        if (left > 0) {
          rows.set(id, left)
          return
        }
        rows.delete(id)
        if (states.get(id)?.status === 'confirm') write(id, { status: 'idle' })
      }
    },
  }
}

/** Pick the message for a failed install. */
function failureText(t: InstallActionProps['t'], error: RpcError): string {
  switch (error.code) {
    case 'skills-sh/not-found': return t('sourceGone')
    case 'skill-manager/invalid-snapshot': return t('invalidSnapshot', { message: error.message })
    case 'skill-manager/reserved-folder': return t('reservedFolder')
    case 'skills-sh/network': return t('errorNetwork')
    case 'skills-sh/rate-limited': return t('errorRateLimited')
    case 'skills-sh/bad-response': return t('errorBadResponse')
    default: return t('installFailed', { message: error.message })
  }
}

function confirmationText(t: InstallActionProps['t'], name: string, confirmation: InstallConfirmation): string {
  const { folder } = confirmation
  if (confirmation.reason === 'reinstall') return t('confirmReinstall', { name, folder })
  return confirmation.owner.kind === 'managed'
    ? t('confirmConflictManaged', { name, folder, owner: confirmation.owner.id })
    : t('confirmConflictUnmanaged', { name, folder })
}

/** The Managed owner a Conflict confirmation names, which the Host checks is still the owner. */
const confirmedOwner = (confirmation: InstallConfirmation): string | undefined =>
  confirmation.reason === 'conflict' && confirmation.owner.kind === 'managed' ? confirmation.owner.id : undefined

/**
 * Render the install control for one result.
 * @param props - translator, Host API, the result and whether it is Managed.
 * @returns the control; nothing for a result that is not Installable.
 */
export function InstallAction({ t, api, result, managed, onInstalled, store: shared }: InstallActionProps): ReactNode {
  const [own] = useState(createInstallStore)
  const store = shared ?? own
  // Only the latest install call for a row may settle it.
  const state = useSyncExternalStore(store.subscribe, store.snapshot).get(result.id) ?? IDLE
  const setState = useCallback((next: State): void => { store.set(result.id, next) }, [store, result.id])
  const actions = useRef<HTMLSpanElement>(null)
  // A confirmation belongs to a row on screen: if a new search drops the row, the question is
  // withdrawn (nothing was overwritten) rather than left to pop up when the row comes back.
  useEffect(() => store.attach(result.id), [store, result.id])

  const install = useCallback((overwrite?: OverwriteIntent, owner?: string): void => {
    const settle = store.begin(result.id)
    const request: InstallRequest = overwrite === undefined ? { id: result.id }
      : owner === undefined ? { id: result.id, overwrite } : { id: result.id, overwrite, owner }
    api.call('install', request).then(
      (reply) => {
        if (!reply.ok) settle({ status: 'failed', error: reply.error, request })
        else if (reply.value.status === 'confirm') settle({ status: 'confirm', confirmation: reply.value })
        else {
          // The page learns about every committed install, even from a row that has gone since.
          onInstalled(reply.value.skill)
          settle({ status: 'idle' })
        }
      },
      (error: unknown) => settle({
        status: 'failed',
        error: { code: 'skill-manager/internal', message: error instanceof Error ? error.message : String(error) },
        request,
      }),
    )
  }, [api, store, result.id, onInstalled])

  const button = ROW_BUTTON
  // Other Sources have no download on skills.sh (ADR-0001): show why instead of a working button.
  if (!result.installable) {
    return <button type="button" style={button} disabled title={t('notInstallable')}>{t('install')}</button>
  }

  const muted = { opacity: 0.7, fontSize: 12 }
  return (
    <span style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
      <span ref={actions} tabIndex={-1} style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
        {managed && state.status !== 'installing' && <span style={{ ...muted, color: 'var(--color-success, inherit)' }}>{t('installed')}</span>}
        {state.status === 'installing'
          ? <button type="button" style={button} disabled aria-busy="true">{t('installing')}</button>
          : <button type="button" style={button} onClick={() => install()}>{managed ? t('reinstall') : t('install')}</button>}
      </span>
      {state.status === 'confirm' && (
        <ConfirmPanel
          title={t('confirmTitle')}
          message={confirmationText(t, result.name, state.confirmation)}
          confirmLabel={t('confirmOverwrite')}
          cancelLabel={t('cancel')}
          closeLabel={t('close')}
          onConfirm={() => install(state.confirmation.reason, confirmedOwner(state.confirmation))}
          onCancel={() => setState({ status: 'idle' })}
          danger
          returnFocus={actions}
        >
          {/* The display name is not unique; the Skill ID says exactly which skill moves in. */}
          <p className={css.skillId}>{result.id}</p>
        </ConfirmPanel>
      )}
      {state.status === 'failed' && (
        <div role="alert" style={{ maxWidth: 360, fontSize: 12 }}>
          {failureText(t, state.error)}{' '}
          {/* A reserved folder name never becomes installable by retrying. */}
          {state.error.code !== 'skill-manager/reserved-folder' && (
            <button type="button" style={button} onClick={() => install(state.request.overwrite, state.request.owner)}>{t('retry')}</button>
          )}
        </div>
      )}
    </span>
  )
}
