// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { InstallAction } from '../../src/client/InstallAction.tsx'
import { en, type SkillManagerKey } from '../../src/client/locales.ts'
import type { SkillManagerApi } from '../../src/client/api-client.ts'
import type { InstallResult, ManagedSkill, RpcResult, SearchResult } from '../../src/protocol.ts'

afterEach(cleanup)

function t(key: SkillManagerKey, params?: Record<string, string | number>): string {
  return en[key].replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? ''))
}

const result: SearchResult = {
  id: 'anthropics/skills/pdf', source: 'anthropics/skills', slug: 'pdf', name: 'PDF', installs: 1, installable: true, pageUrl: 'https://skills.sh/anthropics/skills/pdf',
}

const skill: ManagedSkill = {
  id: result.id, source: result.source, folder: 'pdf', snapshotHash: 's', localHash: 'l', files: { 'SKILL.md': 'x' },
  installedAt: '2026-12-02T12:00:00.000Z', updatedAt: '2026-12-02T12:00:00.000Z',
}

type Reply = RpcResult<InstallResult> | Error | Promise<RpcResult<InstallResult>>

/** A fake Host that answers each install call with the next reply and records every payload. */
function fakeApi(...replies: Reply[]) {
  const payloads: unknown[] = []
  const call = vi.fn<(method: string, payload: unknown) => Promise<unknown>>(async (method, payload) => {
    expect(method).toBe('install')
    payloads.push(payload)
    const next = replies.shift()
    if (next === undefined) throw new Error('unexpected install call')
    if (next instanceof Error) throw next
    return next
  })
  return { api: { call } as unknown as SkillManagerApi, payloads }
}

const installed: RpcResult<InstallResult> = { ok: true, value: { status: 'installed', skill } }

/** Stands in for the page: it marks the row Managed once told about an install. */
function Harness({ api, initiallyManaged, onInstalled }: { api: SkillManagerApi; initiallyManaged: boolean; onInstalled: (skill: ManagedSkill) => void }) {
  const [managed, setManaged] = useState(initiallyManaged)
  return <InstallAction t={t} api={api} result={result} managed={managed} onInstalled={(record) => { setManaged(true); onInstalled(record) }} />
}

function renderAction(api: SkillManagerApi, managed = false, onInstalled = vi.fn<(skill: ManagedSkill) => void>()) {
  const view = render(<Harness api={api} initiallyManaged={managed} onInstalled={onInstalled} />)
  return Object.assign(onInstalled, { unmount: view.unmount })
}

describe('InstallAction', () => {
  it('installs with one click, showing progress, then marks the row installed', async () => {
    let finish: (value: RpcResult<InstallResult>) => void = () => {}
    const { api, payloads } = fakeApi(new Promise(resolve => { finish = resolve }))
    const onInstalled = renderAction(api)

    fireEvent.click(screen.getByRole('button', { name: 'Install PDF' }))
    const pending = screen.getByRole('button', { name: 'Installing PDF' }) as HTMLButtonElement
    expect(pending.disabled).toBe(true)

    finish(installed)
    expect(await screen.findByText('Installed')).toBeTruthy()
    expect(payloads).toEqual([{ id: result.id }])
    expect(onInstalled).toHaveBeenCalledWith(skill)
  })

  it('marks a Managed skill installed and offers a reinstall', () => {
    const { api } = fakeApi()
    renderAction(api, true)
    expect(screen.getByText('Installed')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Install PDF' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Reinstall PDF' })).toBeTruthy()
  })

  it('asks before a reinstall overwrites, and Cancel sends nothing more', async () => {
    const { api, payloads } = fakeApi({ ok: true, value: { status: 'confirm', reason: 'reinstall', folder: 'pdf' } })
    renderAction(api, true)
    fireEvent.click(screen.getByRole('button', { name: 'Reinstall PDF' }))

    const dialog = await screen.findByRole('dialog')
    expect(dialog.getAttribute('aria-label')).toBe(t('confirmReinstallTitle', { name: 'PDF' }))
    expect(dialog.textContent).toContain(t('confirmReinstall', { folder: 'pdf' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(payloads).toEqual([{ id: result.id }])
  })

  it('reinstalls with the reinstall intent once confirmed', async () => {
    const { api, payloads } = fakeApi({ ok: true, value: { status: 'confirm', reason: 'reinstall', folder: 'pdf' } }, installed)
    const onInstalled = renderAction(api, true)
    fireEvent.click(screen.getByRole('button', { name: 'Reinstall PDF' }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: en.reinstall }))
    await vi.waitFor(() => expect(onInstalled).toHaveBeenCalled())
    expect(payloads).toEqual([{ id: result.id }, { id: result.id, overwrite: 'reinstall' }])
  })

  it.each([
    ['an unmanaged folder', { kind: 'unmanaged' as const }, t('confirmConflictUnmanaged', { name: 'PDF' }), { id: result.id, overwrite: 'conflict' }],
    ['another Managed skill', { kind: 'managed' as const, id: 'someone/else/pdf' }, 'someone/else/pdf', { id: result.id, overwrite: 'conflict', owner: 'someone/else/pdf' }],
  ])('explains a Conflict with %s and confirms with the conflict intent', async (_, owner, text, confirmed) => {
    const { api, payloads } = fakeApi({ ok: true, value: { status: 'confirm', reason: 'conflict', folder: 'pdf', owner } }, installed)
    renderAction(api)
    fireEvent.click(screen.getByRole('button', { name: 'Install PDF' }))
    expect((await screen.findByRole('dialog')).textContent).toContain(text)
    // Cancel, focused first, announces which skill would move in.
    const described = (screen.getByRole('button', { name: 'Cancel' }).getAttribute('aria-describedby') ?? '').split(' ')
    expect(described.map(id => document.getElementById(id)?.textContent).join(' ')).toContain(result.id)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: en.confirmOverwrite }))
    expect(await screen.findByText('Installed')).toBeTruthy()
    expect(payloads).toEqual([{ id: result.id }, confirmed])
  })

  it.each([
    ['skills-sh/not-found', en.sourceGone],
    ['skill-manager/invalid-snapshot', t('invalidSnapshot', { message: 'why' })],
    ['skills-sh/network', en.errorNetwork],
    ['skill-manager/internal', 'Install failed: why'],
  ] as const)('shows %s in place with a retry', async (code, text) => {
    const { api, payloads } = fakeApi({ ok: false, error: { code, message: 'why' } }, installed)
    renderAction(api)
    fireEvent.click(screen.getByRole('button', { name: 'Install PDF' }))
    expect((await screen.findByRole('alert')).textContent).toContain(text)
    fireEvent.click(screen.getByRole('button', { name: 'Retry installing PDF' }))
    expect(await screen.findByText('Installed')).toBeTruthy()
    expect(payloads).toHaveLength(2)
  })

  it('tells the page about an install that finishes after the row has gone', async () => {
    let finish: (value: RpcResult<InstallResult>) => void = () => {}
    const { api } = fakeApi(new Promise(resolve => { finish = resolve }))
    const onInstalled = renderAction(api)
    fireEvent.click(screen.getByRole('button', { name: 'Install PDF' }))
    onInstalled.unmount()
    finish(installed)
    await vi.waitFor(() => expect(onInstalled).toHaveBeenCalledWith(skill))
  })

  it('shows a transport failure in place', async () => {
    const { api } = fakeApi(new Error('HTTP 403'))
    renderAction(api)
    fireEvent.click(screen.getByRole('button', { name: 'Install PDF' }))
    expect((await screen.findByRole('alert')).textContent).toContain('HTTP 403')
  })

  it('blocks Install with a reason for a result that is not Installable', () => {
    const { api, payloads } = fakeApi()
    render(<InstallAction t={t} api={api} result={{ ...result, id: 'mintlify.com/x', source: 'mintlify.com', installable: false }} managed={false} onInstalled={vi.fn<(skill: ManagedSkill) => void>()} />)
    const button = screen.getByRole('button', { name: 'Install PDF' })
    expect(button.getAttribute('aria-disabled')).toBe('true')
    // Its tooltip says why, as on DSH's Discover tab.
    expect(document.getElementById(button.getAttribute('aria-describedby') ?? '')?.textContent).toBe(en.notInstallable)
    fireEvent.click(button)
    expect(payloads).toEqual([])
  })

  it('focuses Cancel in a confirmation, and Escape cancels it', async () => {
    const { api, payloads } = fakeApi({ ok: true, value: { status: 'confirm', reason: 'reinstall', folder: 'pdf' } })
    renderAction(api, true)
    const opener = screen.getByRole('button', { name: 'Reinstall PDF' })
    opener.focus()
    fireEvent.click(opener)
    await screen.findByRole('dialog')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(payloads).toHaveLength(1)
    // Focus goes back to the button that opened the dialog.
    expect(document.activeElement).toBe(opener)
  })

  it('confirms in a DSH dialog with an outlined Cancel and a primary action', async () => {
    const { api } = fakeApi({ ok: true, value: { status: 'confirm', reason: 'reinstall', folder: 'pdf' } })
    renderAction(api, true)
    fireEvent.click(screen.getByRole('button', { name: 'Reinstall PDF' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(within(dialog).getByRole('button', { name: 'Cancel' }).dataset.variant).toBe('outline')
    expect(within(dialog).getByRole('button', { name: en.reinstall }).dataset.variant).toBe('primary')
  })

  it('offers no retry for a reserved folder name', async () => {
    const { api } = fakeApi({ ok: false, error: { code: 'skill-manager/reserved-folder', message: 'reserved' } })
    renderAction(api)
    fireEvent.click(screen.getByRole('button', { name: 'Install PDF' }))
    await screen.findByRole('alert')
    expect(screen.queryByRole('button', { name: 'Retry installing PDF' })).toBeNull()
  })
})
