import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { SkillManager } from '../src/skill-manager.ts'
import type { SchedulerClock } from '../src/update-scheduler.ts'
import { SKILL_MD, fakeDownloads, now, pdf, skillDir } from './support/skill-dir.ts'

const docx = { files: [{ path: 'SKILL.md', contents: SKILL_MD.replace('pdf', 'docx') }], hash: 'snap-d' }
const xlsx = { files: [{ path: 'SKILL.md', contents: SKILL_MD.replace('pdf', 'xlsx') }], hash: 'snap-x' }
const next = (snapshot: { files: Array<{ path: string; contents: string }>; hash: string }) =>
  ({ files: snapshot.files.map(file => ({ ...file, contents: `${file.contents}v2\n` })), hash: `${snapshot.hash}-2` })

type Snapshots = Parameters<typeof fakeDownloads>[0]

async function threeInstalled(clock?: SchedulerClock) {
  const catalog: Snapshots = { 'a/b/pdf': pdf, 'a/b/docx': docx, 'a/b/xlsx': xlsx }
  const { skillsSh, urls } = fakeDownloads(catalog)
  const manager = new SkillManager({ skillDir, skillsSh, now, ...clock === undefined ? {} : { clock } })
  for (const id of ['a/b/pdf', 'a/b/docx', 'a/b/xlsx']) await manager.install({ id })
  return { manager, catalog, urls }
}

describe('update all', () => {
  it('lists every skill with an update, flagging local edits, before changing anything', async () => {
    const { manager, catalog } = await threeInstalled()
    catalog['a/b/pdf'] = next(pdf)
    catalog['a/b/docx'] = next(docx)
    await writeFile(join(skillDir, 'docx', 'SKILL.md'), 'mine')
    await manager.checkUpdates()
    expect(await manager.updateAll({})).toEqual({
      status: 'confirm',
      skills: [{ id: 'a/b/docx', local: 'modified' }, { id: 'a/b/pdf', local: 'unchanged' }],
    })
    expect(await readFile(join(skillDir, 'pdf', 'SKILL.md'), 'utf8')).toBe(SKILL_MD)
  })

  it('updates one by one, continues past a failure, and reports each outcome', async () => {
    const { manager, catalog } = await threeInstalled()
    catalog['a/b/pdf'] = next(pdf)
    catalog['a/b/docx'] = next(docx)
    catalog['a/b/xlsx'] = next(xlsx)
    await manager.checkUpdates()
    catalog['a/b/docx'] = 503
    await writeFile(join(skillDir, 'xlsx', 'SKILL.md'), 'edited after the confirmation')

    const result = await manager.updateAll({ confirmed: true, ids: ['a/b/docx', 'a/b/pdf', 'a/b/xlsx'] })
    expect(result).toEqual({
      status: 'done',
      results: [
        { id: 'a/b/docx', outcome: 'failed', code: 'skills-sh/network', message: expect.any(String) },
        { id: 'a/b/pdf', outcome: 'updated' },
        { id: 'a/b/xlsx', outcome: 'confirm', local: 'modified' },
      ],
    })
    expect(await readFile(join(skillDir, 'pdf', 'SKILL.md'), 'utf8')).toBe(`${SKILL_MD}v2\n`)
    expect(await readFile(join(skillDir, 'docx', 'SKILL.md'), 'utf8')).toBe(SKILL_MD.replace('pdf', 'docx'))
    expect(await readFile(join(skillDir, 'xlsx', 'SKILL.md'), 'utf8')).toBe('edited after the confirmation')
    expect((await manager.summary()).updates).toBe(2)
  })

  it('discards edits only for the skills the confirmation flagged', async () => {
    const { manager, catalog } = await threeInstalled()
    catalog['a/b/docx'] = next(docx)
    await manager.checkUpdates()
    await writeFile(join(skillDir, 'docx', 'SKILL.md'), 'mine')
    expect(await manager.updateAll({ confirmed: true, ids: ['a/b/docx'], discardEdits: ['a/b/docx'] })).toEqual({ status: 'done', results: [{ id: 'a/b/docx', outcome: 'updated' }] })
    expect(await readFile(join(skillDir, 'docx', 'SKILL.md'), 'utf8')).toBe(`${SKILL_MD.replace('pdf', 'docx')}v2\n`)
  })
})

describe('summary and background checks', () => {
  it('counts available updates without hashing or downloading', async () => {
    const { manager, catalog, urls } = await threeInstalled()
    expect(await manager.summary()).toEqual({ updates: 0, lastCheckedAt: null, checking: false })
    catalog['a/b/pdf'] = next(pdf)
    await manager.checkUpdates()
    const before = urls.length
    expect(await manager.summary()).toEqual({ updates: 1, lastCheckedAt: '2026-12-02T12:00:03.000Z', checking: false })
    expect(urls.length).toBe(before)
  })

  it('does not count a check that reached skills.sh for no skill as fresh', async () => {
    const { manager, catalog, urls } = await threeInstalled()
    catalog['a/b/pdf'] = 503
    catalog['a/b/docx'] = 503
    catalog['a/b/xlsx'] = 503
    const offline = await manager.checkUpdates()
    expect(offline.failed).toHaveLength(3)
    expect((await manager.summary()).lastCheckedAt).toBeNull()

    // Back online: opening the page checks again instead of waiting out the hour.
    catalog['a/b/pdf'] = next(pdf)
    catalog['a/b/docx'] = docx
    catalog['a/b/xlsx'] = xlsx
    const before = urls.length
    await manager.summary(true)
    await vi.waitFor(async () => { expect((await manager.summary()).updates).toBe(1) })
    expect(urls.length).toBeGreaterThan(before)
  })

  it('joins a running check instead of starting a second one', async () => {
    const { manager, urls } = await threeInstalled()
    const before = urls.length
    const [a, b] = await Promise.all([manager.checkUpdates(), manager.checkUpdates()])
    expect(a).toEqual(b)
    expect(urls.length - before).toBe(3)
  })

  it('refreshes a stale check in the background when the page opens', async () => {
    let fire: () => void = () => {}
    const clock: SchedulerClock = { now: () => 0, setTimeout: (run) => { fire = run; return 1 }, clearTimeout: () => {} }
    const { manager, catalog } = await threeInstalled(clock)
    catalog['a/b/pdf'] = next(pdf)
    const first = await manager.summary(true)
    expect(first.checking).toBe(true)
    await vi.waitFor(async () => expect(await manager.summary()).toMatchObject({ updates: 1, checking: false }))
    // The schedule also runs the check silently on its timer.
    const stop = manager.startBackgroundChecks()
    catalog['a/b/docx'] = next(docx)
    fire()
    await vi.waitFor(async () => expect((await manager.summary()).updates).toBe(2))
    stop()
  })
})

describe('check freshness', () => {
  it('counts a manual check as fresh, so opening the page right after does not re-download', async () => {
    const clock: SchedulerClock = { now: () => Date.UTC(2026, 11, 2, 12, 30), setTimeout: () => 1, clearTimeout: () => {} }
    const { manager, urls } = await threeInstalled(clock)
    await manager.checkUpdates()
    const before = urls.length
    expect((await manager.summary(true)).checking).toBe(false)
    expect(urls.length).toBe(before)
  })
})
