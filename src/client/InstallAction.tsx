/**
 * Install control for one search result: the Install button, its in-progress
 * state, the installed marker and in-place failures, plus the reinstall and
 * Conflict confirmations. The Host never overwrites without the intent sent
 * after the user confirms.
 *
 * With a shared store (the virtual result list), the page renders the
 * confirmations through {@link InstallConfirmations}, so an open dialog stays
 * put while its row scrolls away or moves in re-sorted results.
 */
import { useCallback, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { InstallConfirmation, InstallRequest, ManagedSkill, OverwriteIntent, RpcError, SearchResult } from '../protocol.ts'
import type { SkillManagerApi } from './api-client.ts'
import { Button, StateDot, Tag, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import { ConfirmPanel } from './ConfirmPanel.tsx'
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
  /** Carries its result, so the page can ask while the row is scrolled away or re-sorted. */
  | { readonly status: 'confirm'; readonly confirmation: InstallConfirmation; readonly result: SearchResult }
  | { readonly status: 'failed'; readonly error: RpcError; readonly request: InstallRequest }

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
   * A confirmation for a Skill ID the results no longer list is withdrawn (settles idle), as if cancelled.
   */
  begin(id: string): (state: InstallState) => void
  /**
   * Record which Skill IDs the search results list now, scrolled into view or not. Open
   * confirmations for any other skill are withdrawn: a new search dropped their row. Until the
   * first call every Skill ID counts as listed.
   */
  retain(ids: ReadonlySet<string>): void
}

/** Create an empty {@link InstallStore}. */
export function createInstallStore(): InstallStore {
  let states: ReadonlyMap<string, InstallState> = new Map()
  const tokens = new Map<string, symbol>()
  let listed: ReadonlySet<string> | undefined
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
        write(id, state.status === 'confirm' && listed !== undefined && !listed.has(id) ? { status: 'idle' } : state)
      }
    },
    retain(ids) {
      listed = ids
      for (const [id, state] of states) {
        if (state.status === 'confirm' && !ids.has(id)) write(id, { status: 'idle' })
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

/** Title, message and action label of a reinstall or Conflict dialog. */
function confirmationCopy(t: InstallActionProps['t'], name: string, confirmation: InstallConfirmation): { title: string; message: string; confirmLabel: string } {
  const { folder } = confirmation
  if (confirmation.reason === 'reinstall') {
    return { title: t('confirmReinstallTitle', { name }), message: t('confirmReinstall', { folder }), confirmLabel: t('reinstall') }
  }
  const message = confirmation.owner.kind === 'managed'
    ? t('confirmConflictManaged', { name, folder, owner: confirmation.owner.id })
    : t('confirmConflictUnmanaged', { name, folder })
  return { title: t('confirmConflictTitle', { folder }), message, confirmLabel: t('confirmOverwrite') }
}

/** The Managed owner a Conflict confirmation names, which the Host checks is still the owner. */
const confirmedOwner = (confirmation: InstallConfirmation): string | undefined =>
  confirmation.reason === 'conflict' && confirmation.owner.kind === 'managed' ? confirmation.owner.id : undefined

/** What an install call needs besides its intent. */
interface InstallContext {
  readonly api: SkillManagerApi
  readonly store: InstallStore
  readonly result: SearchResult
  readonly onInstalled: (skill: ManagedSkill) => void
}

/** Ask the Host to install a result; the outcome lands in the store under its Skill ID. */
function startInstall({ api, store, result, onInstalled }: InstallContext, overwrite?: OverwriteIntent, owner?: string): void {
  const settle = store.begin(result.id)
  const request: InstallRequest = overwrite === undefined ? { id: result.id }
    : owner === undefined ? { id: result.id, overwrite } : { id: result.id, overwrite, owner }
  api.call('install', request).then(
    (reply) => {
      if (!reply.ok) settle({ status: 'failed', error: reply.error, request })
      else if (reply.value.status === 'confirm') settle({ status: 'confirm', confirmation: reply.value, result })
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
}

/** The reinstall or Conflict dialog for one result waiting on the user. */
function InstallConfirmation({ t, context, confirmation, returnFocus }: {
  readonly t: InstallActionProps['t']
  readonly context: InstallContext
  readonly confirmation: InstallConfirmation
  readonly returnFocus: () => HTMLElement | null | undefined
}): ReactNode {
  const { result, store } = context
  return (
    <ConfirmPanel
      {...confirmationCopy(t, result.name, confirmation)}
      cancelLabel={t('cancel')}
      closeLabel={t('close')}
      onConfirm={() => { startInstall(context, confirmation.reason, confirmedOwner(confirmation)) }}
      onCancel={() => { store.set(result.id, IDLE) }}
      danger
      returnFocus={returnFocus}
      // The display name is not unique; the Skill ID says exactly which skill moves in.
      detail={result.id}
    />
  )
}

/** The row's action area for a Skill ID, if the row is on screen. */
function actionArea(id: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>('[data-install-actions]')].find(element => element.dataset.installActions === id)
}

/**
 * Every open install confirmation of a shared store, independent of the rows
 * (ConfirmPanel shows one at a time).
 * @param props - translator, Host API, the shared store, the page's install callback and a focus fallback.
 * @returns the dialogs.
 */
export function InstallConfirmations({ t, api, store, onInstalled, fallbackFocus }: {
  readonly t: InstallActionProps['t']
  readonly api: SkillManagerApi
  readonly store: InstallStore
  readonly onInstalled: (skill: ManagedSkill) => void
  /** Where focus goes when the asking row is not on screen (scrolled out of the virtual list). */
  readonly fallbackFocus?: () => HTMLElement | null | undefined
}): ReactNode {
  const states = useSyncExternalStore(store.subscribe, store.snapshot)
  return [...states].map(([id, state]) => state.status === 'confirm' && (
    <InstallConfirmation key={id} t={t} context={{ api, store, result: state.result, onInstalled }} confirmation={state.confirmation}
      returnFocus={() => actionArea(id) ?? fallbackFocus?.()} />
  ))
}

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
  const actions = useRef<HTMLSpanElement>(null)
  const reasonId = useId()
  const context = useMemo(() => ({ api, store, result, onInstalled }), [api, store, result, onInstalled])
  const install = useCallback((overwrite?: OverwriteIntent, owner?: string): void => { startInstall(context, overwrite, owner) }, [context])

  // Other Sources have no download on skills.sh (ADR-0001): a blocked Install that says why, like Discover's.
  if (!result.installable) {
    return (
      <>
        <Tooltip label={t('notInstallable')} side="bottom" portal delayMs={300}>
          <Button variant="outline" size="sm" className={css.blocked} aria-disabled="true" aria-label={t('installTitle', { name: result.name })}
            aria-describedby={reasonId}>
            {t('install')}
          </Button>
        </Tooltip>
        {/* DSH's Tooltip is visual only; screen readers get the reason from here. */}
        <span id={reasonId} hidden>{t('notInstallable')}</span>
      </>
    )
  }

  return (
    <span className={css.control}>
      <span ref={actions} tabIndex={-1} data-install-actions={result.id} className={css.actions}>
        {managed && state.status !== 'installing' && <Tag tone="success">{t('installed')}</Tag>}
        {state.status === 'installing'
          ? (
            <Button variant="outline" size="sm" disabled aria-busy="true" aria-label={t('installingTitle', { name: result.name })} icon={<StateDot state="ongoing" />}>
              {t('installing')}
            </Button>
          )
          : (
            <Button variant={managed ? 'ghost' : 'outline'} size="sm" aria-label={t(managed ? 'reinstallTitle' : 'installTitle', { name: result.name })}
              onClick={() => install()}>
              {managed ? t('reinstall') : t('install')}
            </Button>
          )}
      </span>
      {/* A shared store's confirmations are the page's (InstallConfirmations); a lone control asks itself. */}
      {state.status === 'confirm' && shared === undefined && (
        <InstallConfirmation t={t} context={context} confirmation={state.confirmation} returnFocus={() => actions.current} />
      )}
      {state.status === 'failed' && (
        <span className={css.failure}>
          <span role="alert" className={css.error}><StateDot state="error" />{failureText(t, state.error)}</span>
          {/* A reserved folder name never becomes installable by retrying. */}
          {state.error.code !== 'skill-manager/reserved-folder' && (
            <Button variant="outline" size="sm" aria-label={t('retryInstallTitle', { name: result.name })} onClick={() => install(state.request.overwrite, state.request.owner)}>{t('retry')}</Button>
          )}
        </span>
      )}
    </span>
  )
}
