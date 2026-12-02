// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { InstalledList } from '../../src/client/InstalledList.tsx'
import { en, type SkillManagerKey } from '../../src/client/locales.ts'
import type { SkillManagerApi } from '../../src/client/api-client.ts'
import type { LocalState, ManagedSkill, ManagedSkillStatus } from '../../src/protocol.ts'

afterEach(cleanup)

function t(key: SkillManagerKey, params?: Record<string, string | number>): string {
  return en[key].replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? ''))
}

const record = (id: string): ManagedSkill => ({
  id, source: id.split('/').slice(0, 2).join('/'), folder: id.split('/')[2] ?? '', snapshotHash: 's', localHash: 'l', files: {},
  installedAt: '2026-12-02T12:00:00.000Z', updatedAt: '2026-12-02T12:00:00.000Z',
})
const row = (id: string, local: LocalState, remote: ManagedSkillStatus['remote'] = null): ManagedSkillStatus => ({ skill: record(id), local, remote })

type Handler = (payload: unknown) => unknown

/** A fake Host: one handler per method, each call recorded. */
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

function renderList(handlers: Record<string, Handler>) {
  const fake = fakeApi(handlers)
  const onChanged = vi.fn<() => void>()
  render(<InstalledList t={t} api={fake.api} onChanged={onChanged} />)
  return { ...fake, onChanged }
}

describe('InstalledList', () => {
  it('lists Managed skills with Source, install time, page link and state', async () => {
    renderList({ list: () => ok({ skills: [row('a/b/pdf', 'unchanged'), row('a/b/docx', 'modified'), row('c/d/xlsx', 'missing')] }) })
    const pdf = await screen.findByRole('listitem', { name: 'a/b/pdf' })
    expect(within(pdf).getByRole('link', { name: 'pdf' }).getAttribute('href')).toBe('https://skills.sh/a/b/pdf')
    expect(pdf.textContent).toContain('a/b')
    expect(pdf.textContent).toContain(en.stateUnchanged)
    expect(within(pdf).getByText(new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date('2026-12-02T12:00:00.000Z')), { exact: false })).toBeTruthy()
    expect(screen.getByRole('listitem', { name: 'a/b/docx' }).textContent).toContain(en.stateModified)
    const xlsx = screen.getByRole('listitem', { name: 'c/d/xlsx' })
    expect(xlsx.textContent).toContain(en.stateMissing)
    expect(within(xlsx).getByRole('button', { name: en.reinstall })).toBeTruthy()
    expect(within(xlsx).getByRole('button', { name: en.removeRecord })).toBeTruthy()
    expect(within(xlsx).queryByRole('button', { name: en.uninstall })).toBeNull()
  })

  it('says when nothing is installed yet', async () => {
    renderList({ list: () => ok({ skills: [] }) })
    expect(await screen.findByText(en.installedEmpty)).toBeTruthy()
  })

  it('shows a failed load with a retry', async () => {
    let attempt = 0
    renderList({ list: () => (attempt++ === 0 ? { ok: false, error: { code: 'skill-manager/manifest', message: 'bad manifest' } } : ok({ skills: [] })) })
    expect((await screen.findByRole('alert')).textContent).toContain('bad manifest')
    fireEvent.click(screen.getByRole('button', { name: en.retry }))
    expect(await screen.findByText(en.installedEmpty)).toBeTruthy()
  })

  it('confirms an uninstall, and Cancel sends nothing more', async () => {
    const { calls } = renderList({
      list: () => ok({ skills: [row('a/b/pdf', 'unchanged')] }),
      uninstall: () => ok({ status: 'confirm', local: 'unchanged' }),
    })
    fireEvent.click(await screen.findByRole('button', { name: en.uninstall }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog.textContent).toContain('Uninstall pdf?')
    expect(dialog.textContent).not.toContain('edited')
    fireEvent.click(within(dialog).getByRole('button', { name: en.cancel }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(calls.filter(entry => entry.method === 'uninstall')).toEqual([{ method: 'uninstall', payload: { id: 'a/b/pdf' } }])
  })

  it('warns about local edits and sends the acknowledgement, then drops the row', async () => {
    let listed = [row('a/b/pdf', 'modified')]
    const { calls, onChanged } = renderList({
      list: () => ok({ skills: listed }),
      uninstall: (payload) => {
        if ((payload as { confirmed?: boolean }).confirmed !== true) return ok({ status: 'confirm', local: 'modified' })
        listed = []
        return ok({ status: 'uninstalled' })
      },
    })
    fireEvent.click(await screen.findByRole('button', { name: en.uninstall }))
    expect((await screen.findByRole('alertdialog')).textContent).toContain('edited')
    fireEvent.click(screen.getByRole('button', { name: en.confirmUninstall }))
    expect(await screen.findByText(en.installedEmpty)).toBeTruthy()
    expect(calls.filter(entry => entry.method === 'uninstall').map(entry => entry.payload)).toEqual([
      { id: 'a/b/pdf' },
      { id: 'a/b/pdf', confirmed: true, discardEdits: true },
    ])
    expect(onChanged).toHaveBeenCalled()
  })

  it('shows the row busy while uninstalling, and an error in place with retry', async () => {
    let finish: (value: unknown) => void = () => {}
    let attempt = 0
    renderList({
      list: () => ok({ skills: [row('a/b/pdf', 'unchanged')] }),
      uninstall: (payload) => {
        if ((payload as { confirmed?: boolean }).confirmed !== true) return ok({ status: 'confirm', local: 'unchanged' })
        attempt++
        return attempt === 1 ? new Promise(resolve => { finish = resolve }) : ok({ status: 'uninstalled' })
      },
    })
    fireEvent.click(await screen.findByRole('button', { name: en.uninstall }))
    fireEvent.click(await screen.findByRole('button', { name: en.confirmUninstall }))
    expect(((await screen.findByRole('button', { name: en.working })) as HTMLButtonElement).disabled).toBe(true)
    finish({ ok: false, error: { code: 'skill-manager/unsafe-folder', message: 'tampered' } })
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('tampered')
    fireEvent.click(within(alert).getByRole('button', { name: en.retry }))
    await vi.waitFor(() => expect(attempt).toBe(2))
  })

  it('removes the record of a skill missing locally', async () => {
    let listed = [row('a/b/pdf', 'missing')]
    const { calls } = renderList({
      list: () => ok({ skills: listed }),
      uninstall: () => { listed = []; return ok({ status: 'uninstalled' }) },
    })
    fireEvent.click(await screen.findByRole('button', { name: en.removeRecord }))
    expect(await screen.findByText(en.installedEmpty)).toBeTruthy()
    expect(calls.filter(entry => entry.method === 'uninstall').map(entry => entry.payload)).toEqual([{ id: 'a/b/pdf', confirmed: true, recordOnly: true }])
  })

  it('reinstalls a skill missing locally', async () => {
    let listed = [row('a/b/pdf', 'missing')]
    const { calls, onChanged } = renderList({
      list: () => ok({ skills: listed }),
      install: () => { listed = [row('a/b/pdf', 'unchanged')]; return ok({ status: 'installed', skill: record('a/b/pdf') }) },
    })
    fireEvent.click(await screen.findByRole('button', { name: en.reinstall }))
    expect(await screen.findByText(en.stateUnchanged)).toBeTruthy()
    expect(calls.filter(entry => entry.method === 'install').map(entry => entry.payload)).toEqual([{ id: 'a/b/pdf' }])
    expect(onChanged).toHaveBeenCalled()
  })
  it('refreshes instead of deleting when Remove record finds the folder back', async () => {
    let listed = [row('a/b/pdf', 'missing')]
    const { calls } = renderList({
      list: () => ok({ skills: listed }),
      uninstall: () => { listed = [row('a/b/pdf', 'unchanged')]; return ok({ status: 'confirm', local: 'unchanged' }) },
    })
    fireEvent.click(await screen.findByRole('button', { name: en.removeRecord }))
    expect(await screen.findByText(en.stateUnchanged)).toBeTruthy()
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(calls.filter(entry => entry.method === 'uninstall')).toHaveLength(1)
  })

  it('shows an unreadable skill and warns before uninstalling it', async () => {
    const { calls } = renderList({
      list: () => ok({ skills: [row('a/b/pdf', 'unreadable')] }),
      uninstall: (payload) => ok((payload as { confirmed?: boolean }).confirmed === true ? { status: 'uninstalled' } : { status: 'confirm', local: 'unreadable' }),
    })
    expect(await screen.findByText(en.stateUnreadable)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.uninstall }))
    const dialog = await screen.findByRole('alertdialog', { name: en.uninstallTitle })
    expect(dialog.textContent).toContain(en.unreadableWarning)
    fireEvent.click(within(dialog).getByRole('button', { name: en.confirmUninstall }))
    await vi.waitFor(() => expect(calls.at(-2)?.payload).toEqual({ id: 'a/b/pdf', confirmed: true, discardEdits: true }))
  })

  it('shows a hand-edited install time as written instead of failing', async () => {
    renderList({ list: () => ok({ skills: [{ skill: { ...record('a/b/pdf'), installedAt: 'yesterday' }, local: 'unchanged', remote: null }] }) })
    expect((await screen.findByRole('listitem', { name: 'a/b/pdf' })).textContent).toContain('yesterday')
  })

  it('still confirms under Strict Mode', async () => {
    const { api } = fakeApi({
      list: () => ok({ skills: [row('a/b/pdf', 'unchanged')] }),
      uninstall: () => ok({ status: 'confirm', local: 'unchanged' }),
    })
    render(<StrictMode><InstalledList t={t} api={api} onChanged={vi.fn<() => void>()} /></StrictMode>)
    fireEvent.click(await screen.findByRole('button', { name: en.uninstall }))
    expect(await screen.findByRole('alertdialog')).toBeTruthy()
  })
})
