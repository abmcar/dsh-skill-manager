// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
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

function renderAction(api: SkillManagerApi, managed = false, onInstalled = vi.fn<(skill: ManagedSkill) => void>()) {
  render(<InstallAction t={t} api={api} result={result} managed={managed} onInstalled={onInstalled} />)
  return onInstalled
}

describe('InstallAction', () => {
  it('installs with one click, showing progress, then marks the row installed', async () => {
    let finish: (value: RpcResult<InstallResult>) => void = () => {}
    const { api, payloads } = fakeApi(new Promise(resolve => { finish = resolve }))
    const onInstalled = renderAction(api)

    fireEvent.click(screen.getByRole('button', { name: 'Install' }))
    const pending = screen.getByRole('button', { name: 'Installing…' }) as HTMLButtonElement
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
    expect(screen.queryByRole('button', { name: 'Install' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Reinstall' })).toBeTruthy()
  })

  it('asks before a reinstall overwrites, and Cancel sends nothing more', async () => {
    const { api, payloads } = fakeApi({ ok: true, value: { status: 'confirm', reason: 'reinstall', folder: 'pdf' } })
    renderAction(api, true)
    fireEvent.click(screen.getByRole('button', { name: 'Reinstall' }))

    const dialog = await screen.findByRole('alertdialog')
    expect(dialog.textContent).toContain('Reinstall PDF?')
    expect(dialog.textContent).toContain('"pdf"')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(payloads).toEqual([{ id: result.id }])
  })

  it('reinstalls with the reinstall intent once confirmed', async () => {
    const { api, payloads } = fakeApi({ ok: true, value: { status: 'confirm', reason: 'reinstall', folder: 'pdf' } }, installed)
    const onInstalled = renderAction(api, true)
    fireEvent.click(screen.getByRole('button', { name: 'Reinstall' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Replace' }))
    await vi.waitFor(() => expect(onInstalled).toHaveBeenCalled())
    expect(payloads).toEqual([{ id: result.id }, { id: result.id, overwrite: 'reinstall' }])
  })

  it.each([
    ['an unmanaged folder', { kind: 'unmanaged' as const }, 'Skill Manager did not install'],
    ['another Managed skill', { kind: 'managed' as const, id: 'someone/else/pdf' }, 'someone/else/pdf'],
  ])('explains a Conflict with %s and confirms with the conflict intent', async (_, owner, text) => {
    const { api, payloads } = fakeApi({ ok: true, value: { status: 'confirm', reason: 'conflict', folder: 'pdf', owner } }, installed)
    renderAction(api)
    fireEvent.click(screen.getByRole('button', { name: 'Install' }))
    expect((await screen.findByRole('alertdialog')).textContent).toContain(text)
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }))
    expect(await screen.findByText('Installed')).toBeTruthy()
    expect(payloads).toEqual([{ id: result.id }, { id: result.id, overwrite: 'conflict' }])
  })

  it.each([
    ['skills-sh/not-found', 'skills.sh no longer serves this skill (Source gone).'],
    ['skill-manager/invalid-snapshot', 'skills.sh sent files that cannot be installed safely: why'],
    ['skill-manager/reserved-folder', 'The folder name is reserved in the DSH skill directory, so this skill cannot be installed.'],
    ['skills-sh/network', en.errorNetwork],
    ['skill-manager/internal', 'Install failed: why'],
  ] as const)('shows %s in place with a retry', async (code, text) => {
    const { api, payloads } = fakeApi({ ok: false, error: { code, message: 'why' } }, installed)
    renderAction(api)
    fireEvent.click(screen.getByRole('button', { name: 'Install' }))
    expect((await screen.findByRole('alert')).textContent).toContain(text)
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Installed')).toBeTruthy()
    expect(payloads).toHaveLength(2)
  })

  it('shows a transport failure in place', async () => {
    const { api } = fakeApi(new Error('HTTP 403'))
    renderAction(api)
    fireEvent.click(screen.getByRole('button', { name: 'Install' }))
    expect((await screen.findByRole('alert')).textContent).toContain('HTTP 403')
  })

  it('offers nothing for a result that is not Installable', () => {
    const { api } = fakeApi()
    render(<InstallAction t={t} api={api} result={{ ...result, id: 'mintlify.com/x', source: 'mintlify.com', installable: false }} managed={false} onInstalled={vi.fn<(skill: ManagedSkill) => void>()} />)
    expect(screen.queryByRole('button')).toBeNull()
  })
})
