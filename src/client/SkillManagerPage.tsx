/** The Skill Manager page inside the DSH Settings panel. */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { SkillManagerInfo } from '../protocol.ts'
import type { SkillManagerKey } from './locales.ts'
import type { SkillManagerApi } from './api-client.ts'

/** Props the page needs; the Settings slot supplies `t`, the registration supplies `api`. */
export interface SkillManagerPageProps {
  readonly t: (key: SkillManagerKey, params?: Record<string, string | number>) => string
  readonly api: SkillManagerApi
}

type Outcome =
  | { readonly status: 'ready'; readonly info: SkillManagerInfo }
  | { readonly status: 'failed'; readonly message: string }

/**
 * Render the page: for now, the DSH skill directory read from the Host.
 * @param props - translator and Host API.
 * @returns the page content.
 */
export function SkillManagerPage({ t, api }: SkillManagerPageProps): ReactNode {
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

  const state = result?.attempt === attempt ? result.outcome : { status: 'loading' as const }

  return (
    <section aria-labelledby="skill-manager-title" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <h2 id="skill-manager-title" style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{t('title')}</h2>
      {state.status === 'loading' && <p role="status">{t('loading')}</p>}
      {state.status === 'ready' && state.info.status === 'unsupported' && (
        <div role="alert">
          <p style={{ margin: 0 }}>{t(state.info.reason === 'conflicting-dsh-homes' ? 'unsupportedHomes' : 'unresolvableHome')}</p>
          <ul style={{ margin: 0 }}>
            {state.info.skillDirs.map(dir => <li key={dir}><code>{dir}</code></li>)}
          </ul>
        </div>
      )}
      {state.status === 'ready' && state.info.status === 'ok' && (
        <dl style={{ margin: 0 }}>
          <dt style={{ opacity: 0.7, fontSize: 12 }}>{t('skillDirLabel')}</dt>
          <dd style={{ margin: 0 }}><code data-testid="skill-dir">{state.info.skillDir}</code></dd>
        </dl>
      )}
      {state.status === 'failed' && (
        <div role="alert">
          <p style={{ margin: 0 }}>{t('loadFailed', { message: state.message })}</p>
          <button type="button" onClick={retry}>{t('retry')}</button>
        </div>
      )}
    </section>
  )
}
