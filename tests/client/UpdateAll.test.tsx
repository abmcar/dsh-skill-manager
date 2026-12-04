// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SkillManagerIcon } from '../../src/client/SkillManagerIcon.tsx'
import { SkillManagerPage } from '../../src/client/SkillManagerPage.tsx'
import { UpdateAllControl } from '../../src/client/UpdateAllControl.tsx'
import { en, type SkillManagerKey } from '../../src/client/locales.ts'
import type { SkillManagerApi } from '../../src/client/api-client.ts'
import { createUpdateBadge } from '../../src/client/update-badge.ts'
import type { LocalState, ManagedSkill, ManagedSkillStatus, RemoteState } from '../../src/protocol.ts'

afterEach(cleanup)

function t(key: SkillManagerKey, params?: Record<string, string | number>): string {
  return en[key].replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? ''))
}

const record = (id: string): ManagedSkill => ({
  id, source: id.split('/').slice(0, 2).join('/'), folder: id.split('/')[2] ?? '', snapshotHash: 's', localHash: 'l', files: {},
  installedAt: '2026-12-02T12:00:00.000Z', updatedAt: '2026-12-02T12:00:00.000Z',
})
const row = (id: string, local: LocalState, state: RemoteState | null): ManagedSkillStatus =>
  ({ skill: record(id), local, remote: state === null ? null : { state, checkedAt: '2026-12-02T13:00:00.000Z' } })

type Handler = (payload: unknown) => unknown

function fakeApi(handlers: Record<string, Handler>) {
  const calls: Array<{ method: string; payload: unknown }> = []
  const call = vi.fn<(method: string, payload: unknown) => Promise<unknown>>(async (method, payload) => {
    calls.push({ method, payload })
    const handler = handlers[method]
    if (handler === undefined) throw new Error(`unexpected ${method}`)
    return handler(payload)
  })
  return { api: { call } as unknown as SkillManagerApi, calls }
}

const ok = (value: unknown) => ({ ok: true, value })

describe('UpdateAllControl', () => {
  const skills = [row('a/b/pdf', 'unchanged', 'update-available'), row('a/b/docx', 'modified', 'update-available'), row('a/b/xlsx', 'unchanged', 'up-to-date')]

  it('stays hidden when no update is available', () => {
    const { api } = fakeApi({})
    render(<UpdateAllControl t={t} api={api} skills={[row('a/b/pdf', 'unchanged', 'up-to-date')]} onChanged={vi.fn<() => void>()} />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('asks once, listing every skill and flagging local edits; Cancel sends nothing more', async () => {
    const { api, calls } = fakeApi({ updateAll: () => ok({ status: 'confirm', skills: [{ id: 'a/b/docx', local: 'modified' }, { id: 'a/b/pdf', local: 'unchanged' }] }) })
    render(<UpdateAllControl t={t} api={api} skills={skills} onChanged={vi.fn<() => void>()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Update all (2)' }))
    const dialog = await screen.findByRole('dialog', { name: t('updateAllTitle', { count: 2 }) })
    expect(within(dialog).getAllByRole('listitem').map(item => item.textContent)).toEqual([`a/b/docx${en.stateModified}`, 'a/b/pdf'])
    expect(dialog.textContent).toContain(en.updateAllEditsWarning)
    fireEvent.click(within(dialog).getByRole('button', { name: en.cancel }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(calls).toEqual([{ method: 'updateAll', payload: {} }])
  })

  it('warns about lost edits for an unreadable skill too', async () => {
    const { api } = fakeApi({ updateAll: () => ok({ status: 'confirm', skills: [{ id: 'a/b/docx', local: 'unreadable' }] }) })
    render(<UpdateAllControl t={t} api={api} skills={skills} onChanged={vi.fn<() => void>()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Update all (2)' }))
    const dialog = await screen.findByRole('dialog', { name: t('updateAllTitle', { count: 1 }) })
    expect(dialog.textContent).toContain(en.updateAllEditsWarning)
    expect(en.updateAllEditsWarning).toContain('unreadable')
  })

  it('runs the batch once confirmed and shows a per-skill summary with retry for failures', async () => {
    const onChanged = vi.fn<() => void>()
    const { api, calls } = fakeApi({
      updateAll: (payload) => (payload as { confirmed?: boolean }).confirmed === true
        ? ok({ status: 'done', results: [{ id: 'a/b/docx', outcome: 'failed', code: 'skills-sh/network', message: 'offline' }, { id: 'a/b/pdf', outcome: 'updated' }] })
        : ok({ status: 'confirm', skills: [{ id: 'a/b/docx', local: 'modified' }, { id: 'a/b/pdf', local: 'unchanged' }] }),
      update: () => ok({ status: 'updated', skill: record('a/b/docx') }),
    })
    render(<UpdateAllControl t={t} api={api} skills={skills} onChanged={onChanged} />)
    fireEvent.click(screen.getByRole('button', { name: 'Update all (2)' }))
    fireEvent.click(await screen.findByRole('button', { name: en.confirmUpdate }))
    const summary = await screen.findByRole('status', { name: en.updateAllSummaryTitle })
    expect(summary.textContent).toContain('1 updated, 1 not updated')
    expect(summary.textContent).toContain('a/b/docxFailed: offline')
    expect(calls[1]).toEqual({ method: 'updateAll', payload: { confirmed: true, ids: ['a/b/docx', 'a/b/pdf'], discardEdits: ['a/b/docx'] } })
    expect(onChanged).toHaveBeenCalled()

    fireEvent.click(within(summary).getByRole('button', { name: /^Retry/ }))
    await vi.waitFor(() => expect(summary.textContent).toContain(`a/b/docx${en.updateAllUpdated}`))
    // The retry keeps the edit acknowledgement the user gave for that skill.
    expect(calls[2]).toEqual({ method: 'update', payload: { id: 'a/b/docx', confirmed: true, discardEdits: true } })
  })
})

describe('UpdateAllControl retry', () => {
  it('disables a skill\'s Retry while its retry runs, so one click is one update', async () => {
    let finish: (value: unknown) => void = () => {}
    const skills = [row('a/b/pdf', 'unchanged', 'update-available')]
    const { api, calls } = fakeApi({
      updateAll: (payload) => (payload as { confirmed?: boolean }).confirmed === true
        ? ok({ status: 'done', results: [{ id: 'a/b/pdf', outcome: 'failed', code: 'skills-sh/network', message: 'offline' }] })
        : ok({ status: 'confirm', skills: [{ id: 'a/b/pdf', local: 'unchanged' }] }),
      update: () => new Promise(resolve => { finish = resolve }),
    })
    render(<UpdateAllControl t={t} api={api} skills={skills} onChanged={vi.fn<() => void>()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Update all (1)' }))
    fireEvent.click(await screen.findByRole('button', { name: en.confirmUpdate }))
    fireEvent.click(await screen.findByRole('button', { name: /^Retry/ }))
    expect((screen.getByRole('button', { name: en.working }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByRole('button', { name: /^Retry/ })).toBeNull()
    finish(ok({ status: 'updated', skill: record('a/b/pdf') }))
    expect(await screen.findByText(new RegExp(en.updateAllUpdated))).toBeTruthy()
    expect(calls.filter(entry => entry.method === 'update')).toHaveLength(1)
  })
})

describe('update count badge', () => {
  it('shows the Host\'s count on the nav icon in DSH\'s badge color, and nothing when there are no updates', async () => {
    let updates = 0
    const { api } = fakeApi({ summary: () => ok({ updates, lastCheckedAt: null, checking: false }) })
    const badge = createUpdateBadge(api)
    render(<SkillManagerIcon size={16} badge={badge} />)
    await act(async () => { await badge.refresh() })
    expect(screen.queryByTestId('update-count')).toBeNull()
    updates = 3
    await act(async () => { await badge.refresh() })
    expect(screen.getByTestId('update-count').textContent).toBe('3')
  })

  it('ignores a reply to a read that started before a newer count was set', async () => {
    let answer: (value: unknown) => void = () => {}
    const { api } = fakeApi({ summary: () => new Promise(resolve => { answer = resolve }) })
    const badge = createUpdateBadge(api)
    const stale = badge.refresh()
    badge.set(0)
    answer(ok({ updates: 4, lastCheckedAt: null, checking: false }))
    await stale
    expect(badge.count()).toBe(0)
  })

  it('never surfaces a failed read', async () => {
    const { api } = fakeApi({ summary: () => { throw new Error('offline') } })
    const badge = createUpdateBadge(api)
    render(<SkillManagerIcon size={16} badge={badge} />)
    expect(await badge.refresh()).toBeUndefined()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('page open asks for a stale refresh, shows the count on the tab, and reloads the list when the background check ends', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      let checking = true
      let updates = 0
      let lastCheckedAt: string | null = null
      let listed = [row('a/b/pdf', 'unchanged', null)]
      const { api, calls } = fakeApi({
        info: () => ok({ skillDir: '/d' }),
        managed: () => ok({ skills: [] }),
        list: () => ok({ skills: listed }),
        summary: () => ok({ updates, lastCheckedAt, checking }),
      })
      const badge = createUpdateBadge(api)
      render(<SkillManagerPage t={t} api={api} badge={badge} />)
      await vi.waitFor(() => expect(calls.find(entry => entry.method === 'summary')?.payload).toEqual({ refresh: true }))
      fireEvent.click(screen.getByRole('tab', { name: en.tabInstalled }))
      await screen.findByRole('listitem', { name: 'a/b/pdf' })
      expect(screen.queryByText(en.remoteUpdateAvailable)).toBeNull()

      // The silent check finishes on the Host.
      checking = false
      updates = 1
      lastCheckedAt = '2026-12-02T13:00:00.000Z'
      listed = [row('a/b/pdf', 'unchanged', 'update-available')]
      await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
      expect(await screen.findByText(en.remoteUpdateAvailable)).toBeTruthy()
      expect(screen.getByRole('tab', { name: t('tabInstalledCount', { count: 1 }) })).toBeTruthy()
      expect(screen.queryByRole('dialog')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})
