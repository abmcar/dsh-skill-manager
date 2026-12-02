// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { en, type SkillManagerKey } from '../../src/client/locales.ts'
import type { SkillManagerRpc } from '../../src/client/rpc-client.ts'
import { SkillManagerPage } from '../../src/client/SkillManagerPage.tsx'

afterEach(cleanup)

function t(key: SkillManagerKey, params?: Record<string, string | number>): string {
  return en[key].replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? ''))
}

function fakeRpc(...results: Array<Awaited<ReturnType<SkillManagerRpc['call']>> | Error>): SkillManagerRpc {
  const call = vi.fn<() => Promise<unknown>>(async () => {
    const next = results.shift()
    if (next === undefined) throw new Error('unexpected call')
    if (next instanceof Error) throw next
    return next
  })
  return { call } as unknown as SkillManagerRpc
}

describe('SkillManagerPage', () => {
  it('shows the DSH skill directory fetched from the Host', async () => {
    render(<SkillManagerPage t={t} rpc={fakeRpc({ ok: true, value: { skillDir: '/home/me/.dsh/skills' } })} />)
    expect(await screen.findByText('/home/me/.dsh/skills')).toBeTruthy()
    expect(screen.getByText('DSH skill directory')).toBeTruthy()
  })

  it('shows a refused request and recovers on retry', async () => {
    const rpc = fakeRpc(
      { ok: false, error: { code: 'skill-manager/forbidden', message: 'owner access required', details: {} } },
      { ok: true, value: { skillDir: '/srv/dsh/skills' } },
    )
    render(<SkillManagerPage t={t} rpc={rpc} />)
    expect((await screen.findByRole('alert')).textContent).toContain('owner access required')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('/srv/dsh/skills')).toBeTruthy()
  })

  it('shows a transport failure instead of hanging on loading', async () => {
    render(<SkillManagerPage t={t} rpc={fakeRpc(new Error('HTTP 502'))} />)
    expect((await screen.findByRole('alert')).textContent).toContain('HTTP 502')
  })
})
