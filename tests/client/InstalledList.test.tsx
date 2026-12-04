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
    renderList({ list: () => ok({ skills: [row('a/b/pdf', 'unchanged', { state: 'up-to-date', checkedAt: '2026-12-02T13:00:00.000Z' }), row('a/b/docx', 'modified'), row('c/d/xlsx', 'missing')] }) })
    const pdf = await screen.findByRole('listitem', { name: 'a/b/pdf' })
    expect(within(pdf).getByRole('link', { name: 'pdf' }).getAttribute('href')).toBe('https://skills.sh/a/b/pdf')
    expect(pdf.textContent).toContain('a/b')
    // Up to date and unmodified are the normal case and get no tag.
    expect(pdf.textContent).not.toContain(en.remoteUpToDate)
    expect(pdf.textContent).not.toContain(en.stateUnchanged)
    expect(pdf.textContent).not.toContain(en.remoteUnchecked)
    // A skill without a successful check says so, so it does not read as up to date.
    expect((await screen.findByRole('listitem', { name: 'a/b/docx' })).textContent).toContain(en.remoteUnchecked)
    expect(within(pdf).getByText(new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date('2026-12-02T12:00:00.000Z')), { exact: false })).toBeTruthy()
    expect(screen.getByRole('listitem', { name: 'a/b/docx' }).textContent).toContain(en.stateModified)
    const xlsx = screen.getByRole('listitem', { name: 'c/d/xlsx' })
    expect(xlsx.textContent).toContain(en.stateMissing)
    expect(within(xlsx).getByRole('button', { name: /^Reinstall / })).toBeTruthy()
    expect(within(xlsx).getByRole('button', { name: /^Remove record/ })).toBeTruthy()
    expect(within(xlsx).queryByRole('button', { name: /^Uninstall / })).toBeNull()
  })

  it('says when nothing is installed yet', async () => {
    renderList({ list: () => ok({ skills: [] }) })
    expect(await screen.findByText(en.installedEmpty)).toBeTruthy()
  })

  it('shows a failed load with a retry', async () => {
    let attempt = 0
    renderList({ list: () => (attempt++ === 0 ? { ok: false, error: { code: 'skill-manager/manifest', message: 'bad manifest' } } : ok({ skills: [] })) })
    expect((await screen.findByRole('alert')).textContent).toContain('bad manifest')
    fireEvent.click(screen.getByRole('button', { name: /^Retry/ }))
    expect(await screen.findByText(en.installedEmpty)).toBeTruthy()
  })

  it('confirms an uninstall, and Cancel sends nothing more', async () => {
    const { calls } = renderList({
      list: () => ok({ skills: [row('a/b/pdf', 'unchanged')] }),
      uninstall: () => ok({ status: 'confirm', local: 'unchanged' }),
    })
    fireEvent.click(await screen.findByRole('button', { name: /^Uninstall / }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.getAttribute('aria-label')).toBe(t('uninstallTitle', { name: 'pdf' }))
    expect(dialog.textContent).not.toContain('edited')
    fireEvent.click(within(dialog).getByRole('button', { name: en.cancel }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(calls.filter(entry => entry.method === 'uninstall')).toEqual([{ method: 'uninstall', payload: { id: 'a/b/pdf' } }])
  })

  it('returns focus to the row after Escape, even though its buttons were replaced while the Host answered', async () => {
    let answer: (value: unknown) => void = () => {}
    renderList({
      list: () => ok({ skills: [row('a/b/pdf', 'unchanged')] }),
      uninstall: () => new Promise(resolve => { answer = resolve }),
    })
    const opener = await screen.findByRole('button', { name: /^Uninstall / })
    opener.focus()
    fireEvent.click(opener)
    answer(ok({ status: 'confirm', local: 'unchanged' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.keyDown(dialog, { key: 'Escape' })
    await vi.waitFor(() => expect(document.activeElement?.closest('li')?.getAttribute('aria-label')).toBe('a/b/pdf'))
  })

  it('keeps focus in the row while a confirmed update runs', async () => {
    renderList({
      list: () => ok({ skills: [{ ...row('a/b/pdf', 'unchanged'), remote: { state: 'update-available' } }] }),
      update: (payload) => (payload as { confirmed?: boolean }).confirmed === true ? new Promise(() => {}) : ok({ status: 'confirm', local: 'unchanged' }),
    })
    const opener = await screen.findByRole('button', { name: /^Update (?!all)/ })
    opener.focus()
    fireEvent.click(opener)
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: en.confirmUpdate }))
    await vi.waitFor(() => expect(document.activeElement?.closest('li')?.getAttribute('aria-label')).toBe('a/b/pdf'))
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
    fireEvent.click(await screen.findByRole('button', { name: /^Uninstall / }))
    expect((await screen.findByRole('dialog')).textContent).toContain('edited')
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
    fireEvent.click(await screen.findByRole('button', { name: /^Uninstall / }))
    fireEvent.click(await screen.findByRole('button', { name: en.confirmUninstall }))
    expect(((await screen.findByRole('button', { name: en.working })) as HTMLButtonElement).disabled).toBe(true)
    finish({ ok: false, error: { code: 'skill-manager/unsafe-folder', message: 'tampered' } })
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('tampered')
    fireEvent.click(screen.getByRole('button', { name: /^Retry/ }))
    await vi.waitFor(() => expect(attempt).toBe(2))
  })

  it('removes the record of a skill missing locally', async () => {
    let listed = [row('a/b/pdf', 'missing')]
    const { calls } = renderList({
      list: () => ok({ skills: listed }),
      uninstall: () => { listed = []; return ok({ status: 'uninstalled' }) },
    })
    fireEvent.click(await screen.findByRole('button', { name: /^Remove record/ }))
    expect(await screen.findByText(en.installedEmpty)).toBeTruthy()
    expect(calls.filter(entry => entry.method === 'uninstall').map(entry => entry.payload)).toEqual([{ id: 'a/b/pdf', confirmed: true, recordOnly: true }])
  })

  it('reinstalls a skill missing locally', async () => {
    let listed = [row('a/b/pdf', 'missing')]
    const { calls, onChanged } = renderList({
      list: () => ok({ skills: listed }),
      install: () => { listed = [row('a/b/pdf', 'unchanged')]; return ok({ status: 'installed', skill: record('a/b/pdf') }) },
    })
    fireEvent.click(await screen.findByRole('button', { name: /^Reinstall / }))
    await vi.waitFor(() => expect(screen.queryByText(en.stateMissing)).toBeNull())
    expect(screen.getByRole('button', { name: /^Uninstall / })).toBeTruthy()
    expect(calls.filter(entry => entry.method === 'install').map(entry => entry.payload)).toEqual([{ id: 'a/b/pdf' }])
    expect(onChanged).toHaveBeenCalled()
  })
  it('refreshes instead of deleting when Remove record finds the folder back', async () => {
    let listed = [row('a/b/pdf', 'missing')]
    const { calls } = renderList({
      list: () => ok({ skills: listed }),
      uninstall: () => { listed = [row('a/b/pdf', 'unchanged')]; return ok({ status: 'confirm', local: 'unchanged' }) },
    })
    fireEvent.click(await screen.findByRole('button', { name: /^Remove record/ }))
    await vi.waitFor(() => expect(screen.queryByText(en.stateMissing)).toBeNull())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(calls.filter(entry => entry.method === 'uninstall')).toHaveLength(1)
  })

  it('shows an unreadable skill and warns before uninstalling it', async () => {
    const { calls } = renderList({
      list: () => ok({ skills: [row('a/b/pdf', 'unreadable')] }),
      uninstall: (payload) => ok((payload as { confirmed?: boolean }).confirmed === true ? { status: 'uninstalled' } : { status: 'confirm', local: 'unreadable' }),
    })
    expect(await screen.findByText(en.stateUnreadable)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^Uninstall / }))
    const dialog = await screen.findByRole('dialog', { name: t('uninstallTitle', { name: 'pdf' }) })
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
    fireEvent.click(await screen.findByRole('button', { name: /^Uninstall / }))
    expect(await screen.findByRole('dialog')).toBeTruthy()
  })
})

describe('InstalledList updates', () => {
  const checked = (state: 'up-to-date' | 'update-available' | 'source-gone') => ({ state, checkedAt: '2026-12-02T13:00:00.000Z' })

  it('checks for updates on request, showing progress, then each skill\'s state', async () => {
    let finish: (value: unknown) => void = () => {}
    let listed = [row('a/b/pdf', 'unchanged'), row('a/b/docx', 'unchanged')]
    renderList({
      list: () => ok({ skills: listed }),
      checkUpdates: () => new Promise(resolve => { finish = resolve }),
    })
    fireEvent.click(await screen.findByRole('button', { name: en.checkUpdates }))
    expect((screen.getByRole('button', { name: en.checking }) as HTMLButtonElement).disabled).toBe(true)
    // The Host now serves the checked states with the list.
    listed = [row('a/b/pdf', 'unchanged', checked('update-available')), row('a/b/docx', 'unchanged', checked('source-gone'))]
    finish(ok({ checkedAt: '2026-12-02T13:00:00.000Z', failed: [], skills: listed }))
    await screen.findByText(en.remoteUpdateAvailable)
    const pdf = screen.getByRole('listitem', { name: 'a/b/pdf' })
    expect(within(pdf).getByRole('button', { name: /^Update (?!all)/ })).toBeTruthy()
    const docx = screen.getByRole('listitem', { name: 'a/b/docx' })
    expect(docx.textContent).toContain(en.remoteSourceGone)
    expect(within(docx).queryByRole('button', { name: /^Update (?!all)/ })).toBeNull()
    // Source gone skills can still be uninstalled.
    expect(within(docx).getByRole('button', { name: /^Uninstall / })).toBeTruthy()
    expect(screen.getByText(/Last checked/)).toBeTruthy()
  })

  it('shows skills that could not be checked, keeping their state, with a retry', async () => {
    let attempt = 0
    renderList({
      list: () => ok({ skills: [row('a/b/pdf', 'unchanged', checked('update-available'))] }),
      checkUpdates: () => {
        attempt++
        return ok({
          checkedAt: '2026-12-02T14:00:00.000Z',
          failed: attempt === 1 ? [{ id: 'a/b/pdf', code: 'skills-sh/network', message: 'down' }] : [],
          skills: [row('a/b/pdf', 'unchanged', checked('update-available'))],
        })
      },
    })
    fireEvent.click(await screen.findByRole('button', { name: en.checkUpdates }))
    const alert = await screen.findByRole('alert')
    // Each failed skill is listed with the reason, so the user knows what to fix.
    expect(alert.textContent).toContain('a/b/pdf: down')
    expect(screen.getByRole('listitem', { name: 'a/b/pdf' }).textContent).toContain(en.remoteUpdateAvailable)
    fireEvent.click(screen.getByRole('button', { name: /^Retry/ }))
    await vi.waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('shows a failed check without changing the list', async () => {
    renderList({
      list: () => ok({ skills: [row('a/b/pdf', 'unchanged', checked('update-available'))] }),
      checkUpdates: () => ({ ok: false, error: { code: 'skill-manager/manifest', message: 'bad manifest' } }),
    })
    fireEvent.click(await screen.findByRole('button', { name: en.checkUpdates }))
    expect((await screen.findByRole('alert')).textContent).toContain('bad manifest')
    const pdf = screen.getByRole('listitem', { name: 'a/b/pdf' })
    expect(pdf.textContent).toContain(en.remoteUpdateAvailable)
    expect(within(pdf).getByRole('button', { name: /^Update (?!all)/ })).toBeTruthy()
  })

  it('confirms an update, warning about local edits; Cancel sends nothing more', async () => {
    const { calls } = renderList({
      list: () => ok({ skills: [row('a/b/pdf', 'modified', checked('update-available'))] }),
      update: () => ok({ status: 'confirm', local: 'modified' }),
    })
    fireEvent.click(await screen.findByRole('button', { name: /^Update (?!all)/ }))
    const dialog = await screen.findByRole('dialog', { name: t('updateTitle', { name: 'pdf' }) })
    expect(dialog.textContent).toContain(en.modifiedWarning)
    fireEvent.click(within(dialog).getByRole('button', { name: en.cancel }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(calls.filter(entry => entry.method === 'update').map(entry => entry.payload)).toEqual([{ id: 'a/b/pdf' }])
  })

  it('updates once confirmed and refreshes the row', async () => {
    let listed = [row('a/b/pdf', 'unchanged', checked('update-available'))]
    const { calls, onChanged } = renderList({
      list: () => ok({ skills: listed }),
      update: (payload) => {
        if ((payload as { confirmed?: boolean }).confirmed !== true) return ok({ status: 'confirm', local: 'unchanged' })
        listed = [row('a/b/pdf', 'unchanged', checked('up-to-date'))]
        return ok({ status: 'updated', skill: record('a/b/pdf') })
      },
    })
    fireEvent.click(await screen.findByRole('button', { name: /^Update (?!all)/ }))
    fireEvent.click(await screen.findByRole('button', { name: en.confirmUpdate }))
    await vi.waitFor(() => expect(within(screen.getByRole('listitem', { name: 'a/b/pdf' })).getByRole('button', { name: /^Uninstall / })).toBeTruthy())
    const pdf = screen.getByRole('listitem', { name: 'a/b/pdf' })
    expect(pdf.textContent).not.toContain(en.remoteUpdateAvailable)
    expect(within(pdf).queryByRole('button', { name: /^Update (?!all)/ })).toBeNull()
    expect(calls.filter(entry => entry.method === 'update').map(entry => entry.payload)).toEqual([{ id: 'a/b/pdf' }, { id: 'a/b/pdf', confirmed: true }])
    expect(onChanged).toHaveBeenCalled()
  })

  it('shows a failed update in place with retry, and Source gone in words', async () => {
    let attempt = 0
    renderList({
      list: () => ok({ skills: [row('a/b/pdf', 'unchanged', checked('update-available'))] }),
      update: (payload) => {
        if ((payload as { confirmed?: boolean }).confirmed !== true) return ok({ status: 'confirm', local: 'unchanged' })
        attempt++
        return { ok: false, error: { code: 'skills-sh/not-found', message: 'gone' } }
      },
    })
    fireEvent.click(await screen.findByRole('button', { name: /^Update (?!all)/ }))
    fireEvent.click(await screen.findByRole('button', { name: en.confirmUpdate }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(en.sourceGone)
    fireEvent.click(screen.getByRole('button', { name: /^Retry/ }))
    await vi.waitFor(() => expect(attempt).toBe(2))
  })
})
