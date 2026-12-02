/** The Skill Manager page inside the DSH Settings panel. */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { ManagedSkill, SearchResult, SkillManagerInfo } from '../protocol.ts'
import { InstallAction } from './InstallAction.tsx'
import type { SkillManagerKey } from './locales.ts'
import type { SkillManagerApi } from './api-client.ts'
import { SkillSearch } from './SkillSearch.tsx'

/** Props the page needs; the Settings slot supplies `t`, the registration supplies `api`. */
export interface SkillManagerPageProps {
  readonly t: (key: SkillManagerKey, params?: Record<string, string | number>) => string
  readonly api: SkillManagerApi
}

/**
 * The Skill IDs of every Managed skill, loaded once and extended as installs finish.
 * A failed load leaves the set empty: markers are a convenience, and the Host still asks before any overwrite.
 */
function useManagedIds(api: SkillManagerApi): { readonly ids: ReadonlySet<string>; readonly add: (skill: ManagedSkill) => void } {
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    const controller = new AbortController()
    api.call('managed', undefined, controller.signal).then(
      (reply) => {
        if (!reply.ok || controller.signal.aborted) return
        const loaded = reply.value.skills.map(skill => skill.id)
        setIds(previous => new Set([...previous, ...loaded]))
      },
      () => {},
    )
    return () => { controller.abort() }
  }, [api])
  const add = useCallback((skill: ManagedSkill) => { setIds(previous => new Set(previous).add(skill.id)) }, [])
  return { ids, add }
}

type Outcome =
  | { readonly status: 'ready'; readonly info: SkillManagerInfo }
  | { readonly status: 'failed'; readonly message: string }

/**
 * Render the page: skills.sh search, and the DSH skill directory read from the Host.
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

  const managed = useManagedIds(api)
  const renderAction = useCallback((row: SearchResult) => (
    <InstallAction t={t} api={api} result={row} managed={managed.ids.has(row.id)} onInstalled={managed.add} />
  ), [t, api, managed])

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
      {state.status === 'failed' && (
        <div role="alert">
          <p style={{ margin: 0 }}>{t('loadFailed', { message: state.message })}</p>
          <button type="button" onClick={retry}>{t('retry')}</button>
        </div>
      )}
      <SkillSearch t={t} api={api} renderAction={renderAction} />
    </section>
  )
}
