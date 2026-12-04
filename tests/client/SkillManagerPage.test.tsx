// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { en, type SkillManagerKey } from '../../src/client/locales.ts'
import type { SkillManagerApi } from '../../src/client/api-client.ts'
import { SkillManagerPage } from '../../src/client/SkillManagerPage.tsx'
import { ROW_HEIGHT, useFakeLayout } from './layout.ts'

afterEach(cleanup)
useFakeLayout()

function t(key: SkillManagerKey, params?: Record<string, string | number>): string {
  return en[key].replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? ''))
}

/** Answers `info` calls in order; the Managed list is empty. */
function fakeApi(...results: Array<Awaited<ReturnType<SkillManagerApi['call']>> | Error>): SkillManagerApi {
  const call = vi.fn<(method: string) => Promise<unknown>>(async (method) => {
    if (method === 'managed') return { ok: true, value: { skills: [] } }
    const next = results.shift()
    if (next === undefined) throw new Error('unexpected call')
    if (next instanceof Error) throw next
    return next
  })
  return { call } as unknown as SkillManagerApi
}

describe('SkillManagerPage', () => {
  it('heads the page like DSH\'s own Settings pages: a title and a one-line intro', async () => {
    render(<SkillManagerPage t={t} api={fakeApi({ ok: true, value: { skillDir: '/d' } })} />)
    expect(screen.getByRole('heading', { level: 2, name: en.title })).toBeTruthy()
    expect(screen.getByText(en.intro)).toBeTruthy()
    await screen.findByText('/d')
  })

  it('shows the DSH skill directory fetched from the Host', async () => {
    render(<SkillManagerPage t={t} api={fakeApi({ ok: true, value: { skillDir: '/home/me/.dsh/skills' } })} />)
    expect(await screen.findByText('/home/me/.dsh/skills')).toBeTruthy()
    expect(screen.getByText(en.skillDirLabel)).toBeTruthy()
  })

  it('shows a failed result and recovers on retry', async () => {
    const api = fakeApi(
      { ok: false, error: { code: 'skill-manager/bad-request', message: 'invalid payload' } },
      { ok: true, value: { skillDir: '/srv/dsh/skills' } },
    )
    render(<SkillManagerPage t={t} api={api} />)
    expect((await screen.findByRole('alert')).textContent).toContain('invalid payload')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('/srv/dsh/skills')).toBeTruthy()
  })

  it('explains an unusable mirror URL that the Host fell back from', async () => {
    render(<SkillManagerPage t={t} api={fakeApi({ ok: true, value: { skillDir: '/d', mirrorError: 'skills.sh mirror URL must use http or https' } })} />)
    expect((await screen.findByRole('alert')).textContent).toContain('mirror URL must use http or https')
  })

  it('shows a transport failure instead of hanging on loading', async () => {
    render(<SkillManagerPage t={t} api={fakeApi(new Error('HTTP 502'))} />)
    expect((await screen.findByRole('alert')).textContent).toContain('HTTP 502')
  })
})

describe('SkillManagerPage installed markers', () => {
  const skill = {
    id: 'anthropics/skills/pdf', source: 'anthropics/skills', folder: 'pdf', snapshotHash: 's', localHash: 'l', files: {},
    installedAt: '2026-12-02T12:00:00.000Z', updatedAt: '2026-12-02T12:00:00.000Z',
  }
  const row = (id: string) => ({ id, source: id.split('/').slice(0, 2).join('/'), slug: id.split('/')[2] ?? '', name: id, installs: 1, installable: true, pageUrl: `https://skills.sh/${id}` })

  it('marks results that are already Managed skills, and marks new installs at once', async () => {
    // A fake Host whose Manifest follows installs; installing docx displaces nothing here.
    const manifest = [skill]
    const call = vi.fn<(method: string) => Promise<unknown>>(async (method) => {
      switch (method) {
        case 'info': return { ok: true, value: { skillDir: '/d' } }
        case 'managed': return { ok: true, value: { skills: [...manifest] } }
        case 'search': return { ok: true, value: { query: 'pdf', results: [row('anthropics/skills/pdf'), row('other/repo/docx')] } }
        case 'describe': return { ok: false, error: { code: 'skills-sh/not-found', message: '' } }
        case 'install': {
          const record = { ...skill, id: 'other/repo/docx', folder: 'docx' }
          manifest.push(record)
          return { ok: true, value: { status: 'installed', skill: record } }
        }
        default: throw new Error(method)
      }
    })
    render(<SkillManagerPage t={t} api={{ call } as unknown as SkillManagerApi} />)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'pdf' } })
    const pdf = await screen.findByRole('listitem', { name: 'anthropics/skills/pdf' })
    expect(within(pdf).getByText('Installed')).toBeTruthy()
    const docx = screen.getByRole('listitem', { name: 'other/repo/docx' })
    expect(within(docx).queryByText('Installed')).toBeNull()

    fireEvent.click(within(docx).getByRole('button', { name: /^Install\b/ }))
    expect(await within(docx).findByText('Installed')).toBeTruthy()
    // The page reloads the Manifest after an install, so it stays in step with the Host.
    await vi.waitFor(() => expect(call.mock.calls.filter(([method]) => method === 'managed')).toHaveLength(2))
    expect(within(screen.getByRole('listitem', { name: 'other/repo/docx' })).getByText('Installed')).toBeTruthy()
  })

  it('keeps an install under way when its row scrolls out of view and back', async () => {
    const results = Array.from({ length: 40 }, (_, index) => row(`o/r/s${index}`))
    const call = vi.fn<(method: string) => Promise<unknown>>(async (method) => {
      switch (method) {
        case 'info': return { ok: true, value: { skillDir: '/d' } }
        case 'managed': return { ok: true, value: { skills: [] } }
        case 'search': return { ok: true, value: { query: 'ss', results } }
        case 'describe': return { ok: false, error: { code: 'skills-sh/not-found', message: '' } }
        case 'install': return new Promise(() => {})
        default: throw new Error(method)
      }
    })
    render(<SkillManagerPage t={t} api={{ call } as unknown as SkillManagerApi} />)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ss' } })
    const first = await screen.findByRole('listitem', { name: 'o/r/s0' })
    fireEvent.click(within(first).getByRole('button', { name: /^Install\b/ }))
    expect(within(first).getByRole('button', { name: 'Installing o/r/s0' })).toBeTruthy()
    const viewport = document.querySelector<HTMLElement>('[data-results-viewport]')!
    viewport.scrollTop = 30 * ROW_HEIGHT
    fireEvent.scroll(viewport)
    await vi.waitFor(() => expect(screen.queryByRole('listitem', { name: 'o/r/s0' })).toBeNull())
    viewport.scrollTop = 0
    fireEvent.scroll(viewport)
    const back = await screen.findByRole('listitem', { name: 'o/r/s0' })
    expect(within(back).getByRole('button', { name: 'Installing o/r/s0' })).toBeTruthy()
    expect(call.mock.calls.filter(([method]) => method === 'install')).toHaveLength(1)
  })

  it('shows an overwrite question that arrives after its row scrolled away and back', async () => {
    const results = Array.from({ length: 40 }, (_, index) => row(`o/r/s${index}`))
    let answer: (value: unknown) => void = () => {}
    const call = vi.fn<(method: string) => Promise<unknown>>(async (method) => {
      switch (method) {
        case 'info': return { ok: true, value: { skillDir: '/d' } }
        case 'managed': return { ok: true, value: { skills: [] } }
        case 'search': return { ok: true, value: { query: 'ss', results } }
        case 'describe': return { ok: false, error: { code: 'skills-sh/not-found', message: '' } }
        case 'install': return new Promise(resolve => { answer = resolve })
        default: throw new Error(method)
      }
    })
    render(<SkillManagerPage t={t} api={{ call } as unknown as SkillManagerApi} />)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ss' } })
    fireEvent.click(within(await screen.findByRole('listitem', { name: 'o/r/s0' })).getByRole('button', { name: /^Install\b/ }))
    const viewport = document.querySelector<HTMLElement>('[data-results-viewport]')!
    viewport.scrollTop = 30 * ROW_HEIGHT
    fireEvent.scroll(viewport)
    await vi.waitFor(() => expect(screen.queryByRole('listitem', { name: 'o/r/s0' })).toBeNull())
    viewport.scrollTop = 0
    fireEvent.scroll(viewport)
    await screen.findByRole('listitem', { name: 'o/r/s0' })
    answer({ ok: true, value: { status: 'confirm', reason: 'conflict', folder: 's0', owner: { kind: 'unmanaged' } } })
    expect((await screen.findByRole('dialog')).textContent).toContain('o/r/s0')
  })

  it('keeps an overwrite question that arrives while its row is scrolled away, and shows it when the row is back', async () => {
    const results = Array.from({ length: 40 }, (_, index) => row(`o/r/s${index}`))
    let answer: (value: unknown) => void = () => {}
    const call = vi.fn<(method: string) => Promise<unknown>>(async (method) => {
      switch (method) {
        case 'info': return { ok: true, value: { skillDir: '/d' } }
        case 'managed': return { ok: true, value: { skills: [] } }
        case 'search': return { ok: true, value: { query: 'ss', results } }
        case 'describe': return { ok: false, error: { code: 'skills-sh/not-found', message: '' } }
        case 'install': return new Promise(resolve => { answer = resolve })
        default: throw new Error(method)
      }
    })
    render(<SkillManagerPage t={t} api={{ call } as unknown as SkillManagerApi} />)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ss' } })
    fireEvent.click(within(await screen.findByRole('listitem', { name: 'o/r/s0' })).getByRole('button', { name: /^Install\b/ }))
    const viewport = document.querySelector<HTMLElement>('[data-results-viewport]')!
    viewport.scrollTop = 30 * ROW_HEIGHT
    fireEvent.scroll(viewport)
    await vi.waitFor(() => expect(screen.queryByRole('listitem', { name: 'o/r/s0' })).toBeNull())
    answer({ ok: true, value: { status: 'confirm', reason: 'conflict', folder: 's0', owner: { kind: 'unmanaged' } } })
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
    viewport.scrollTop = 0
    fireEvent.scroll(viewport)
    expect((await screen.findByRole('dialog')).textContent).toContain('o/r/s0')
  })

  it('keeps an open overwrite dialog while new results move its row out of view', async () => {
    const results = Array.from({ length: 40 }, (_, index) => row(`o/r/s${index}`))
    const call = vi.fn<(method: string, payload?: { query?: string }) => Promise<unknown>>(async (method, payload) => {
      switch (method) {
        case 'info': return { ok: true, value: { skillDir: '/d' } }
        case 'managed': return { ok: true, value: { skills: [] } }
        case 'search': return { ok: true, value: { query: payload?.query, results: payload?.query === 'ss' ? results : [...results.slice(1), results[0]] } }
        case 'describe': return { ok: false, error: { code: 'skills-sh/not-found', message: '' } }
        case 'install': return { ok: true, value: { status: 'confirm', reason: 'conflict', folder: 's0', owner: { kind: 'unmanaged' } } }
        default: throw new Error(method)
      }
    })
    render(<SkillManagerPage t={t} api={{ call } as unknown as SkillManagerApi} />)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ss' } })
    fireEvent.click(within(await screen.findByRole('listitem', { name: 'o/r/s0' })).getByRole('button', { name: /^Install\b/ }))
    await screen.findByRole('dialog')
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'sss' } })
    await vi.waitFor(() => expect(screen.queryByRole('listitem', { name: 'o/r/s0' })).toBeNull())
    expect(screen.getByRole('dialog').textContent).toContain('o/r/s0')
  })

  it('holds an install question while the Installed tab is open, and focuses the search box after it if the row is out of view', async () => {
    const results = Array.from({ length: 40 }, (_, index) => row(`o/r/s${index}`))
    let answer: (value: unknown) => void = () => {}
    const call = vi.fn<(method: string) => Promise<unknown>>(async (method) => {
      switch (method) {
        case 'info': return { ok: true, value: { skillDir: '/d' } }
        case 'managed': return { ok: true, value: { skills: [] } }
        case 'list': return { ok: true, value: { skills: [] } }
        case 'search': return { ok: true, value: { query: 'ss', results } }
        case 'describe': return { ok: false, error: { code: 'skills-sh/not-found', message: '' } }
        case 'install': return new Promise(resolve => { answer = resolve })
        default: throw new Error(method)
      }
    })
    render(<SkillManagerPage t={t} api={{ call } as unknown as SkillManagerApi} />)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ss' } })
    fireEvent.click(within(await screen.findByRole('listitem', { name: 'o/r/s0' })).getByRole('button', { name: /^Install\b/ }))
    const viewport = document.querySelector<HTMLElement>('[data-results-viewport]')!
    viewport.scrollTop = 30 * ROW_HEIGHT
    fireEvent.scroll(viewport)
    await vi.waitFor(() => expect(screen.queryByRole('listitem', { name: 'o/r/s0' })).toBeNull())
    fireEvent.click(screen.getByRole('tab', { name: en.tabInstalled }))
    answer({ ok: true, value: { status: 'confirm', reason: 'conflict', folder: 's0', owner: { kind: 'unmanaged' } } })
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: en.tabSearch }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole('searchbox')))
  })

  it('drops the marker of a Managed skill displaced by a Conflict', async () => {
    let manifest = [skill]
    const call = vi.fn<(method: string) => Promise<unknown>>(async (method) => {
      switch (method) {
        case 'info': return { ok: true, value: { skillDir: '/d' } }
        case 'managed': return { ok: true, value: { skills: [...manifest] } }
        case 'search': return { ok: true, value: { query: 'pdf', results: [row('anthropics/skills/pdf'), row('openai/skills/pdf')] } }
        case 'describe': return { ok: false, error: { code: 'skills-sh/not-found', message: '' } }
        case 'install': {
          const record = { ...skill, id: 'openai/skills/pdf' }
          manifest = [record]
          return { ok: true, value: { status: 'installed', skill: record } }
        }
        default: throw new Error(method)
      }
    })
    render(<SkillManagerPage t={t} api={{ call } as unknown as SkillManagerApi} />)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'pdf' } })
    const anthropic = await screen.findByRole('listitem', { name: 'anthropics/skills/pdf' })
    expect(within(anthropic).getByText('Installed')).toBeTruthy()
    fireEvent.click(within(screen.getByRole('listitem', { name: 'openai/skills/pdf' })).getByRole('button', { name: /^Install\b/ }))
    await vi.waitFor(() => expect(within(screen.getByRole('listitem', { name: 'anthropics/skills/pdf' })).queryByText('Installed')).toBeNull())
    expect(within(screen.getByRole('listitem', { name: 'openai/skills/pdf' })).getByText('Installed')).toBeTruthy()
  })
})

describe('SkillManagerPage tabs', () => {
  it('switches to the Installed tab, which lists Managed skills, and keeps the search when switching back', async () => {
    const managedSkill = {
      id: 'a/b/pdf', source: 'a/b', folder: 'pdf', snapshotHash: 's', localHash: 'l', files: {},
      installedAt: '2026-12-02T12:00:00.000Z', updatedAt: '2026-12-02T12:00:00.000Z',
    }
    const call = vi.fn<(method: string) => Promise<unknown>>(async (method) => {
      switch (method) {
        case 'info': return { ok: true, value: { skillDir: '/d' } }
        case 'managed': return { ok: true, value: { skills: [managedSkill] } }
        case 'list': return { ok: true, value: { skills: [{ skill: managedSkill, local: 'modified', remote: null }] } }
        case 'search': return { ok: true, value: { query: 'pd', results: [] } }
        default: throw new Error(method)
      }
    })
    render(<SkillManagerPage t={t} api={{ call } as unknown as SkillManagerApi} />)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'pd' } })
    fireEvent.click(screen.getByRole('tab', { name: en.tabInstalled }))
    const row = await screen.findByRole('listitem', { name: 'a/b/pdf' })
    expect(row.textContent).toContain(en.stateModified)
    fireEvent.click(screen.getByRole('tab', { name: en.tabSearch }))
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('pd')
  })

  it('follows DSH\'s tab keyboard pattern: arrows and Home/End move selection and focus, only the selected tab is tabbable', async () => {
    const call = vi.fn<(method: string) => Promise<unknown>>(async (method) => {
      switch (method) {
        case 'info': return { ok: true, value: { skillDir: '/d' } }
        case 'managed': return { ok: true, value: { skills: [] } }
        case 'list': return { ok: true, value: { skills: [] } }
        default: throw new Error(method)
      }
    })
    render(<SkillManagerPage t={t} api={{ call } as unknown as SkillManagerApi} />)
    const search = screen.getByRole('tab', { name: en.tabSearch })
    const installed = screen.getByRole('tab', { name: en.tabInstalled })
    expect([search.tabIndex, installed.tabIndex]).toEqual([0, -1])
    fireEvent.keyDown(search, { key: 'ArrowRight' })
    expect(installed.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(installed)
    expect([search.tabIndex, installed.tabIndex]).toEqual([-1, 0])
    fireEvent.keyDown(installed, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(search)
    fireEvent.keyDown(search, { key: 'End' })
    expect(document.activeElement).toBe(installed)
    fireEvent.keyDown(installed, { key: 'Home' })
    expect(search.getAttribute('aria-selected')).toBe('true')
    // Modified keys stay with the browser (Alt+Left is Back in some browsers).
    fireEvent.keyDown(search, { key: 'ArrowRight', altKey: true })
    expect(search.getAttribute('aria-selected')).toBe('true')
    await screen.findByText('/d')
  })

  it('withdraws an open overwrite question when a new search drops its row', async () => {
    const row = (id: string) => ({ id, source: id.split('/').slice(0, 2).join('/'), slug: id.split('/')[2] ?? '', name: id, installs: 1, installable: true, pageUrl: `https://skills.sh/${id}` })
    const call = vi.fn<(method: string, payload?: { query?: string }) => Promise<unknown>>(async (method, payload) => {
      switch (method) {
        case 'info': return { ok: true, value: { skillDir: '/d' } }
        case 'managed': return { ok: true, value: { skills: [] } }
        case 'search': return { ok: true, value: { query: payload?.query, results: payload?.query === 'pdf' ? [row('a/b/pdf')] : [row('c/d/docx')] } }
        case 'describe': return { ok: false, error: { code: 'skills-sh/not-found', message: '' } }
        case 'install': return { ok: true, value: { status: 'confirm', reason: 'conflict', folder: 'pdf', owner: { kind: 'unmanaged' } } }
        default: throw new Error(method)
      }
    })
    render(<SkillManagerPage t={t} api={{ call } as unknown as SkillManagerApi} />)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'pdf' } })
    fireEvent.click(within(await screen.findByRole('listitem', { name: 'a/b/pdf' })).getByRole('button', { name: /^Install\b/ }))
    expect((await screen.findByRole('dialog')).textContent).toContain('a/b/pdf')
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'docx' } })
    await screen.findByRole('listitem', { name: 'c/d/docx' })
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'pdf' } })
    await screen.findByRole('listitem', { name: 'a/b/pdf' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(call.mock.calls.filter(([method]) => method === 'install')).toHaveLength(1)
  })

  it('drops an overwrite question that arrives after a new search removed its row', async () => {
    const row = (id: string) => ({ id, source: id.split('/').slice(0, 2).join('/'), slug: id.split('/')[2] ?? '', name: id, installs: 1, installable: true, pageUrl: `https://skills.sh/${id}` })
    let answer: (value: unknown) => void = () => {}
    const call = vi.fn<(method: string, payload?: { query?: string }) => Promise<unknown>>(async (method, payload) => {
      switch (method) {
        case 'info': return { ok: true, value: { skillDir: '/d' } }
        case 'managed': return { ok: true, value: { skills: [] } }
        case 'search': return { ok: true, value: { query: payload?.query, results: payload?.query === 'pdf' ? [row('a/b/pdf')] : [row('c/d/docx')] } }
        case 'describe': return { ok: false, error: { code: 'skills-sh/not-found', message: '' } }
        case 'install': return new Promise(resolve => { answer = resolve })
        default: throw new Error(method)
      }
    })
    render(<SkillManagerPage t={t} api={{ call } as unknown as SkillManagerApi} />)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'pdf' } })
    fireEvent.click(within(await screen.findByRole('listitem', { name: 'a/b/pdf' })).getByRole('button', { name: /^Install\b/ }))
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'docx' } })
    await screen.findByRole('listitem', { name: 'c/d/docx' })
    answer({ ok: true, value: { status: 'confirm', reason: 'conflict', folder: 'pdf', owner: { kind: 'unmanaged' } } })
    // Let the reply land while the row is gone.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'pdf' } })
    const back = await screen.findByRole('listitem', { name: 'a/b/pdf' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(within(back).getByRole('button', { name: /^Install\b/ })).toBeTruthy()
  })

  it('offers a way to Discover from an empty Installed tab', async () => {
    const call = vi.fn<(method: string) => Promise<unknown>>(async (method) => {
      switch (method) {
        case 'info': return { ok: true, value: { skillDir: '/d' } }
        case 'managed': return { ok: true, value: { skills: [] } }
        case 'list': return { ok: true, value: { skills: [] } }
        default: throw new Error(method)
      }
    })
    render(<SkillManagerPage t={t} api={{ call } as unknown as SkillManagerApi} />)
    fireEvent.click(screen.getByRole('tab', { name: en.tabInstalled }))
    expect(await screen.findByText(en.installedEmptyTitle)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.goDiscover }))
    const discover = screen.getByRole('tab', { name: en.tabSearch })
    expect(discover.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(discover)
  })
})
