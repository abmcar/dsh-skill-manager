import { readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MANIFEST_FILE } from '../src/manifest.ts'
import { SkillManager } from '../src/skill-manager.ts'
import { SKILL_MD, entries, fakeDownloads, now, pdf, readManifest, skillDir } from './support/skill-dir.ts'

const pdf2 = { files: [{ path: 'SKILL.md', contents: `${SKILL_MD}v2\n` }], hash: 'snap-2' }
const docx = { files: [{ path: 'SKILL.md', contents: SKILL_MD.replace('pdf', 'docx') }], hash: 'snap-d' }

type Snapshots = Parameters<typeof fakeDownloads>[0]

/**
 * A manager over a fake skills.sh whose catalog the test can change, as
 * skills.sh changes between an install and a later check.
 */
function liveManager(initial: Snapshots) {
  const catalog: Snapshots = { ...initial }
  // The fake reads the catalog on every request, so later edits are what skills.sh serves next.
  const { skillsSh, urls } = fakeDownloads(catalog)
  return { manager: new SkillManager({ skillDir, skillsSh, now }), catalog, urls }
}

async function installed() {
  const live = liveManager({ 'anthropics/skills/pdf': pdf, 'anthropics/skills/docx': docx })
  await live.manager.install({ id: 'anthropics/skills/pdf' })
  await live.manager.install({ id: 'anthropics/skills/docx' })
  return live
}

const remoteOf = async (manager: SkillManager, id: string) =>
  (await manager.list()).skills.find(entry => entry.skill.id === id)?.remote

describe('check for updates', () => {
  it('marks each skill up to date, update available or Source gone', async () => {
    const { manager: skills, catalog } = await installed()
    // The install itself saw the current Snapshot.
    expect(await remoteOf(skills, 'anthropics/skills/pdf')).toEqual({ state: 'up-to-date', checkedAt: '2026-12-02T12:00:00.000Z' })

    catalog['anthropics/skills/pdf'] = pdf2
    catalog['anthropics/skills/docx'] = 404
    const result = await skills.checkUpdates()

    expect(result.failed).toEqual([])
    expect(result.checkedAt).toBe('2026-12-02T12:00:02.000Z')
    expect(result.skills.map(entry => [entry.skill.id, entry.remote?.state])).toEqual([
      ['anthropics/skills/docx', 'source-gone'],
      ['anthropics/skills/pdf', 'update-available'],
    ])
    // A check never touches files or the Manifest.
    expect(await readFile(join(skillDir, 'pdf', 'SKILL.md'), 'utf8')).toBe(SKILL_MD)
    expect(await entries()).toEqual([MANIFEST_FILE, 'docx', 'pdf'])
    // Results stay on the Host and are served with the list.
    expect(await remoteOf(skills, 'anthropics/skills/pdf')).toEqual({ state: 'update-available', checkedAt: '2026-12-02T12:00:02.000Z' })
  })

  it('reports up to date when the Snapshot hash is unchanged', async () => {
    const { manager: skills } = await installed()
    const result = await skills.checkUpdates()
    expect(result.skills.map(entry => entry.remote?.state)).toEqual(['up-to-date', 'up-to-date'])
  })

  it('shows a network error without changing the last known state', async () => {
    const { manager: skills, catalog } = await installed()
    catalog['anthropics/skills/pdf'] = pdf2
    await skills.checkUpdates()

    catalog['anthropics/skills/pdf'] = 503
    const result = await skills.checkUpdates()
    expect(result.failed).toEqual([{ id: 'anthropics/skills/pdf', code: 'skills-sh/network', message: expect.any(String) }])
    expect(result.skills.find(entry => entry.skill.id === 'anthropics/skills/pdf')?.remote).toEqual({ state: 'update-available', checkedAt: '2026-12-02T12:00:02.000Z' })
    expect(result.skills.find(entry => entry.skill.id === 'anthropics/skills/docx')?.remote?.state).toBe('up-to-date')
  })

  it('treats a malformed Snapshot as a failed check, not as an update', async () => {
    const { manager: skills, catalog } = await installed()
    catalog['anthropics/skills/pdf'] = { files: [{ path: '../x', contents: '' }], hash: 'evil' }
    const result = await skills.checkUpdates()
    expect(result.failed).toEqual([{ id: 'anthropics/skills/pdf', code: 'skill-manager/invalid-snapshot', message: expect.any(String) }])
    // The last known state (from the install) stands.
    expect(result.skills.find(entry => entry.skill.id === 'anthropics/skills/pdf')?.remote).toEqual({ state: 'up-to-date', checkedAt: '2026-12-02T12:00:00.000Z' })
  })
})

describe('update one skill', () => {
  it('asks for confirmation first and touches nothing', async () => {
    const { manager: skills, catalog } = await installed()
    catalog['anthropics/skills/pdf'] = pdf2
    const before = await readManifest()
    expect(await skills.update({ id: 'anthropics/skills/pdf' })).toEqual({ status: 'confirm', local: 'unchanged' })
    expect(await readFile(join(skillDir, 'pdf', 'SKILL.md'), 'utf8')).toBe(SKILL_MD)
    expect(await readManifest()).toEqual(before)
  })

  it('replaces the folder atomically and refreshes both hashes once confirmed', async () => {
    const { manager: skills, catalog } = await installed()
    catalog['anthropics/skills/pdf'] = pdf2
    await skills.checkUpdates()
    const result = await skills.update({ id: 'anthropics/skills/pdf', confirmed: true })

    expect(result).toMatchObject({ status: 'updated', skill: { id: 'anthropics/skills/pdf', snapshotHash: 'snap-2', installedAt: '2026-12-02T12:00:00.000Z' } })
    expect(await readdir(join(skillDir, 'pdf'))).toEqual(['SKILL.md'])
    expect(await readFile(join(skillDir, 'pdf', 'SKILL.md'), 'utf8')).toBe(`${SKILL_MD}v2\n`)
    const manifest = await readManifest() as { skills: Array<{ id: string; snapshotHash: string; localHash: string }> }
    const record = manifest.skills.find(skill => skill.id === 'anthropics/skills/pdf')
    expect(record?.snapshotHash).toBe('snap-2')
    expect(record?.localHash).not.toBe('65fa2087af82bf2f58ffd7368809bc642d701e398956f219d0ba8966e3e37d05')
    expect(await entries()).toEqual([MANIFEST_FILE, 'docx', 'pdf'])
    const status = (await skills.list()).skills.find(entry => entry.skill.id === 'anthropics/skills/pdf')
    expect(status).toMatchObject({ local: 'unchanged', remote: { state: 'up-to-date' } })
  })

  it('flags local edits and needs them acknowledged', async () => {
    const { manager: skills, catalog } = await installed()
    catalog['anthropics/skills/pdf'] = pdf2
    await writeFile(join(skillDir, 'pdf', 'SKILL.md'), `${SKILL_MD}mine\n`)
    expect(await skills.update({ id: 'anthropics/skills/pdf', confirmed: true })).toEqual({ status: 'confirm', local: 'modified' })
    expect(await readFile(join(skillDir, 'pdf', 'SKILL.md'), 'utf8')).toBe(`${SKILL_MD}mine\n`)
    expect(await skills.update({ id: 'anthropics/skills/pdf', confirmed: true, discardEdits: true })).toMatchObject({ status: 'updated' })
    expect(await readFile(join(skillDir, 'pdf', 'SKILL.md'), 'utf8')).toBe(`${SKILL_MD}v2\n`)
  })

  it.each([
    ['a network failure', 503, 'network'],
    ['a bad file', { files: [{ path: 'SKILL.md', contents: 'no front matter' }], hash: 'snap-3' }, undefined],
    ['a path escape', { files: [...pdf2.files, { path: '../../evil', contents: 'x' }], hash: 'snap-3' }, undefined],
  ] as const)('keeps the old folder and Manifest entry after %s', async (_, reply, kind) => {
    const { manager: skills, catalog } = await installed()
    const before = await readManifest()
    catalog['anthropics/skills/pdf'] = reply as never
    let error: unknown
    try {
      await skills.update({ id: 'anthropics/skills/pdf', confirmed: true })
    } catch (caught: unknown) {
      error = caught
    }
    expect(error).toBeInstanceOf(Error)
    if (kind !== undefined) expect(error).toMatchObject({ kind })
    expect(await readFile(join(skillDir, 'pdf', 'scripts', 'fill.py'), 'utf8')).toBe('print(1)\n')
    expect(await readManifest()).toEqual(before)
    expect(await entries()).toEqual([MANIFEST_FILE, 'docx', 'pdf'])
  })

  it('marks Source gone when skills.sh no longer serves the skill, keeping its files and uninstall', async () => {
    const { manager: skills, catalog } = await installed()
    catalog['anthropics/skills/pdf'] = 404
    await expect(skills.update({ id: 'anthropics/skills/pdf', confirmed: true })).rejects.toMatchObject({ kind: 'not-found' })
    expect(await remoteOf(skills, 'anthropics/skills/pdf')).toMatchObject({ state: 'source-gone' })
    expect(await readFile(join(skillDir, 'pdf', 'SKILL.md'), 'utf8')).toBe(SKILL_MD)
    expect(await skills.uninstall({ id: 'anthropics/skills/pdf', confirmed: true })).toEqual({ status: 'uninstalled' })
  })

  it('refuses a Skill ID that is not Managed', async () => {
    const { manager: skills } = await installed()
    await expect(skills.update({ id: 'someone/else/pdf', confirmed: true })).rejects.toMatchObject({ code: 'not-managed' })
  })

  it('reinstalls a skill missing locally', async () => {
    const { manager: skills, catalog } = await installed()
    catalog['anthropics/skills/pdf'] = pdf2
    await rm(join(skillDir, 'pdf'), { recursive: true })
    expect(await skills.update({ id: 'anthropics/skills/pdf', confirmed: true })).toMatchObject({ status: 'updated' })
    expect(await readFile(join(skillDir, 'pdf', 'SKILL.md'), 'utf8')).toBe(`${SKILL_MD}v2\n`)
  })
})
