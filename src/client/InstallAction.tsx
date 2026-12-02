/**
 * Install control for one search result: the Install button, its in-progress
 * state, the reinstall and Conflict confirmations, the installed marker and
 * in-place failures. The Host never overwrites without the intent this
 * control sends after the user confirms.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { InstallConfirmation, ManagedSkill, OverwriteIntent, RpcError, SearchResult } from '../protocol.ts'
import type { SkillManagerApi } from './api-client.ts'
import type { SkillManagerKey } from './locales.ts'

/** Props of {@link InstallAction}. */
export interface InstallActionProps {
  readonly t: (key: SkillManagerKey, params?: Record<string, string | number>) => string
  readonly api: SkillManagerApi
  readonly result: SearchResult
  /** Whether the result is already a Managed skill. */
  readonly managed: boolean
  /** Called with the Manifest record after a successful install. */
  readonly onInstalled: (skill: ManagedSkill) => void
}

type State =
  | { readonly status: 'idle' }
  | { readonly status: 'installing' }
  | { readonly status: 'confirm'; readonly confirmation: InstallConfirmation }
  | { readonly status: 'failed'; readonly error: RpcError; readonly overwrite: OverwriteIntent | undefined }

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

/**
 * Render the install control for one result.
 * @param props - translator, Host API, the result and whether it is Managed.
 * @returns the control; nothing for a result that is not Installable.
 */
export function InstallAction({ t, api, result, managed: recorded, onInstalled }: InstallActionProps): ReactNode {
  const [state, setState] = useState<State>({ status: 'idle' })
  // Marked at once on success, before the page's Managed list catches up.
  const [installedHere, setInstalledHere] = useState(false)
  const managed = recorded || installedHere
  // Only the latest install call may settle the control; unmounting drops all.
  const current = useRef<symbol>(undefined)
  useEffect(() => () => { current.current = undefined }, [])

  const install = useCallback((overwrite?: OverwriteIntent): void => {
    const token = Symbol(result.id)
    current.current = token
    setState({ status: 'installing' })
    const settle = (next: State): void => {
      if (current.current === token) setState(next)
    }
    api.call('install', overwrite === undefined ? { id: result.id } : { id: result.id, overwrite }).then(
      (reply) => {
        if (!reply.ok) settle({ status: 'failed', error: reply.error, overwrite })
        else if (reply.value.status === 'confirm') settle({ status: 'confirm', confirmation: reply.value })
        else {
          if (current.current !== token) return
          setState({ status: 'idle' })
          setInstalledHere(true)
          onInstalled(reply.value.skill)
        }
      },
      (error: unknown) => settle({
        status: 'failed',
        error: { code: 'skill-manager/internal', message: error instanceof Error ? error.message : String(error) },
        overwrite,
      }),
    )
  }, [api, result.id, onInstalled])

  if (!result.installable) return null

  const button = { padding: '2px 10px', font: 'inherit', fontSize: 12 }
  const muted = { opacity: 0.7, fontSize: 12 }
  return (
    <span style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
      <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
        {managed && state.status !== 'installing' && <span style={{ ...muted, color: 'var(--color-success, inherit)' }}>{t('installed')}</span>}
        {state.status === 'installing'
          ? <button type="button" style={button} disabled aria-busy="true">{t('installing')}</button>
          : <button type="button" style={button} disabled={state.status === 'confirm'} onClick={() => install()}>{managed ? t('reinstall') : t('install')}</button>}
      </span>
      {state.status === 'confirm' && (
        <div role="alertdialog" aria-label={t('confirmTitle')} style={{ maxWidth: 360, padding: 8, fontSize: 12, border: '1px solid color-mix(in srgb, currentColor 25%, transparent)', borderRadius: 6 }}>
          <p style={{ margin: '0 0 6px' }}>{confirmationText(t, result.name, state.confirmation)}</p>
          <span style={{ display: 'inline-flex', gap: 6 }}>
            <button type="button" style={button} onClick={() => install(state.confirmation.reason)}>{t('confirmOverwrite')}</button>
            <button type="button" style={button} onClick={() => setState({ status: 'idle' })}>{t('cancel')}</button>
          </span>
        </div>
      )}
      {state.status === 'failed' && (
        <div role="alert" style={{ maxWidth: 360, fontSize: 12 }}>
          {failureText(t, state.error)}{' '}
          <button type="button" style={button} onClick={() => install(state.overwrite)}>{t('retry')}</button>
        </div>
      )}
    </span>
  )
}
