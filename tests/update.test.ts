import { mkdirSync, writeFileSync } from 'node:fs'
import { readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { MANIFEST_FILE } from '../src/manifest.ts'
import { SkillManager } from '../src/skill-manager.ts'
import { CASE_INSENSITIVE, SKILL_MD, entries, fakeDownloads, now, pdf, readManifest, skillDir } from './support/skill-dir.ts'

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
    ['a network failure', 503, 'SkillsShError'],
    ['a bad file', { files: [{ path: 'SKILL.md', contents: 'no front matter' }], hash: 'snap-3' }, 'InvalidSnapshotError'],
    ['a path escape', { files: [...pdf2.files, { path: '../../evil', contents: 'x' }], hash: 'snap-3' }, 'InvalidSnapshotError'],
  ] as const)('keeps the old folder and Manifest entry after %s', async (_, reply, name) => {
    const { manager: skills, catalog } = await installed()
    const before = await readManifest()
    catalog['anthropics/skills/pdf'] = reply as never
    let error: unknown
    try {
      await skills.update({ id: 'anthropics/skills/pdf', confirmed: true })
    } catch (caught: unknown) {
      error = caught
    }
    expect(error).toMatchObject({ name })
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

describe('update races and tampering', () => {
  it('does not overwrite an edited folder that came back during the download', async () => {
    const { manager: skills, catalog } = await installed()
    await rm(join(skillDir, 'pdf'), { recursive: true })
    catalog['anthropics/skills/pdf'] = () => {
      // The user restores an edited copy while the new Snapshot downloads.
      mkdirSync(join(skillDir, 'pdf'))
      writeFileSync(join(skillDir, 'pdf', 'SKILL.md'), 'restored with edits')
      return Response.json(pdf2)
    }
    expect(await skills.update({ id: 'anthropics/skills/pdf', confirmed: true })).toEqual({ status: 'confirm', local: 'modified' })
    expect(await readFile(join(skillDir, 'pdf', 'SKILL.md'), 'utf8')).toBe('restored with edits')
  })

  it('does not overwrite a folder edited after the confirmation', async () => {
    const { manager: skills, catalog } = await installed()
    catalog['anthropics/skills/pdf'] = () => {
      writeFileSync(join(skillDir, 'pdf', 'SKILL.md'), 'edited meanwhile')
      return Response.json(pdf2)
    }
    expect(await skills.update({ id: 'anthropics/skills/pdf', confirmed: true })).toEqual({ status: 'confirm', local: 'modified' })
    expect(await readFile(join(skillDir, 'pdf', 'SKILL.md'), 'utf8')).toBe('edited meanwhile')
    expect(await entries()).toEqual([MANIFEST_FILE, 'docx', 'pdf'])
  })

  it.runIf(CASE_INSENSITIVE)('refuses to update a folder another record also resolves to', async () => {
    const { manager: skills, catalog } = await installed()
    const manifest = await readManifest() as { skills: Array<Record<string, unknown>> }
    manifest.skills.push({ ...manifest.skills[1], id: 'someone/else/PDF', folder: 'PDF' })
    await writeFile(join(skillDir, MANIFEST_FILE), JSON.stringify(manifest))
    catalog['anthropics/skills/pdf'] = pdf2
    await expect(skills.update({ id: 'anthropics/skills/pdf', confirmed: true })).rejects.toMatchObject({ code: 'unsafe-folder' })
    expect(await readFile(join(skillDir, 'pdf', 'SKILL.md'), 'utf8')).toBe(SKILL_MD)
  })

  it('lets a newer observation win over a slower, older check', async () => {
    const { manager: skills, catalog } = await installed()
    let release: () => void = () => {}
    const gate = new Promise<void>(resolve => { release = resolve })
    let calls = 0
    catalog['anthropics/skills/pdf'] = (() => {
      calls++
      // The check's request is slow and answers with the Snapshot it saw before skills.sh changed.
      if (calls === 1) return gate.then(() => Response.json(pdf))
      return Response.json(pdf2)
    }) as never
    const check = skills.checkUpdates()
    await skills.update({ id: 'anthropics/skills/pdf', confirmed: true })
    release()
    await check
    expect(await remoteOf(skills, 'anthropics/skills/pdf')).toMatchObject({ state: 'up-to-date' })
  })

  it('does not hold up other writes while an update downloads', async () => {
    const { manager: skills, catalog } = await installed()
    let release: () => void = () => {}
    const gate = new Promise<void>(resolve => { release = resolve })
    catalog['anthropics/skills/pdf'] = (() => gate.then(() => Response.json(pdf2))) as never
    const update = skills.update({ id: 'anthropics/skills/pdf', confirmed: true })
    // The uninstall finishes while the update's download is still pending.
    expect(await skills.uninstall({ id: 'anthropics/skills/docx', confirmed: true })).toEqual({ status: 'uninstalled' })
    release()
    expect(await update).toMatchObject({ status: 'updated' })
    expect((await skills.managed()).skills.map(skill => skill.id)).toEqual(['anthropics/skills/pdf'])
    expect(await entries()).toEqual([MANIFEST_FILE, 'pdf'])
  })

  it('does not bring back a skill uninstalled while its update downloaded', async () => {
    const { manager: skills, catalog, urls } = await installed()
    let release: () => void = () => {}
    const gate = new Promise<void>(resolve => { release = resolve })
    catalog['anthropics/skills/pdf'] = (() => gate.then(() => Response.json(pdf2))) as never
    const before = urls.length
    const update = skills.update({ id: 'anthropics/skills/pdf', confirmed: true })
    await vi.waitFor(() => { expect(urls.length).toBeGreaterThan(before) })
    expect(await skills.uninstall({ id: 'anthropics/skills/pdf', confirmed: true })).toEqual({ status: 'uninstalled' })
    release()
    await expect(update).rejects.toMatchObject({ code: 'not-managed' })
    expect(await entries()).toEqual([MANIFEST_FILE, 'docx'])
  })

  it('never sends a hand-edited non-Installable record to skills.sh', async () => {
    const { manager: skills, urls } = await installed()
    const manifest = await readManifest() as { skills: Array<Record<string, unknown>> }
    manifest.skills.push({ ...manifest.skills[0], id: 'mintlify.com/mintlify', source: 'mintlify.com', folder: 'mintlify' })
    await writeFile(join(skillDir, MANIFEST_FILE), JSON.stringify(manifest))
    const before = urls.length
    const result = await skills.checkUpdates()
    expect(result.failed).toEqual([{ id: 'mintlify.com/mintlify', code: 'skill-manager/bad-request', message: expect.any(String) }])
    expect(urls.slice(before).some(url => url.includes('mintlify'))).toBe(false)
  })
})
