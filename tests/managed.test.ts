import { chmod, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MANIFEST_FILE } from '../src/manifest.ts'
import { SkillManagerError } from '../src/skill-manager.ts'
import { CASE_INSENSITIVE, SKILL_MD, entries, manager, outside, pdf, readManifest, skillDir } from './support/skill-dir.ts'

const docx = { files: [{ path: 'SKILL.md', contents: SKILL_MD.replace('pdf', 'docx') }], hash: 'snap-d' }

async function installBoth() {
  const fixture = manager({ 'anthropics/skills/pdf': pdf, 'anthropics/skills/docx': docx })
  await fixture.manager.install({ id: 'anthropics/skills/pdf' })
  await fixture.manager.install({ id: 'anthropics/skills/docx' })
  return fixture
}

/** Replace the Manifest with a hand-written one, as a tampered or older file would be. */
async function tamper(edit: (skills: Array<Record<string, unknown>>) => void): Promise<void> {
  const manifest = await readManifest() as { skills: Array<Record<string, unknown>> }
  edit(manifest.skills)
  await writeFile(join(skillDir, MANIFEST_FILE), JSON.stringify(manifest))
}

async function failure(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise
  } catch (error: unknown) {
    if (error instanceof Error) return error
    throw error
  }
  throw new Error('expected the call to fail')
}

describe('list', () => {
  it('shows only Managed skills, each with its local state', async () => {
    const { manager: skills } = await installBoth()
    // An unmanaged skill and a dot-folder sit next to them and are never listed.
    await mkdir(join(skillDir, 'mine'))
    await writeFile(join(skillDir, 'mine', 'SKILL.md'), 'mine')

    const { skills: listed } = await skills.list()
    expect(listed.map(entry => [entry.skill.id, entry.local])).toEqual([
      ['anthropics/skills/docx', 'unchanged'],
      ['anthropics/skills/pdf', 'unchanged'],
    ])
    expect(listed[1]?.skill).toMatchObject({ source: 'anthropics/skills', folder: 'pdf', installedAt: '2026-12-02T12:00:00.000Z' })
  })

  it.each([
    ['an edited file', async () => { await writeFile(join(skillDir, 'pdf', 'SKILL.md'), `${SKILL_MD}edited\n`) }],
    ['an added file', async () => { await writeFile(join(skillDir, 'pdf', 'notes.md'), 'mine') }],
    ['a deleted file', async () => { await rm(join(skillDir, 'pdf', 'scripts', 'fill.py')) }],
    ['a symlink inside', async () => { await symlink(outside, join(skillDir, 'pdf', 'link')) }],
  ])('flags %s as locally modified', async (_, edit) => {
    const { manager: skills } = await installBoth()
    await edit()
    const { skills: listed } = await skills.list()
    expect(listed.find(entry => entry.skill.id === 'anthropics/skills/pdf')?.local).toBe('modified')
  })

  it('flags a deleted folder as missing locally', async () => {
    const { manager: skills } = await installBoth()
    await rm(join(skillDir, 'pdf'), { recursive: true })
    const { skills: listed } = await skills.list()
    expect(listed.find(entry => entry.skill.id === 'anthropics/skills/pdf')?.local).toBe('missing')
  })

  it('treats a tampered entry pointing outside the directory as missing, without reading there', async () => {
    const { manager: skills } = await installBoth()
    await writeFile(join(outside, 'SKILL.md'), 'precious')
    await tamper((list) => { list[1]!.folder = '../../outside' })
    const { skills: listed } = await skills.list()
    expect(listed.find(entry => entry.skill.id === 'anthropics/skills/pdf')?.local).toBe('missing')
  })
})

describe('uninstall', () => {
  it('asks for confirmation first and touches nothing', async () => {
    const { manager: skills } = await installBoth()
    const before = await readManifest()
    expect(await skills.uninstall({ id: 'anthropics/skills/pdf' })).toEqual({ status: 'confirm', local: 'unchanged' })
    expect(await entries()).toEqual([MANIFEST_FILE, 'docx', 'pdf'])
    expect(await readManifest()).toEqual(before)
  })

  it('removes exactly the folder and its Manifest entry once confirmed', async () => {
    const { manager: skills } = await installBoth()
    await mkdir(join(skillDir, 'mine'))
    expect(await skills.uninstall({ id: 'anthropics/skills/pdf', confirmed: true })).toEqual({ status: 'uninstalled' })
    expect(await entries()).toEqual([MANIFEST_FILE, 'docx', 'mine'])
    const manifest = await readManifest() as { skills: Array<{ id: string }> }
    expect(manifest.skills.map(skill => skill.id)).toEqual(['anthropics/skills/docx'])
  })

  it('flags local edits and needs them acknowledged before deleting', async () => {
    const { manager: skills } = await installBoth()
    await writeFile(join(skillDir, 'pdf', 'SKILL.md'), 'edited')

    expect(await skills.uninstall({ id: 'anthropics/skills/pdf' })).toEqual({ status: 'confirm', local: 'modified' })
    // A confirmation given while the files were unchanged does not cover edits made since.
    expect(await skills.uninstall({ id: 'anthropics/skills/pdf', confirmed: true })).toEqual({ status: 'confirm', local: 'modified' })
    expect(await readFile(join(skillDir, 'pdf', 'SKILL.md'), 'utf8')).toBe('edited')

    expect(await skills.uninstall({ id: 'anthropics/skills/pdf', confirmed: true, discardEdits: true })).toEqual({ status: 'uninstalled' })
    expect(await entries()).toEqual([MANIFEST_FILE, 'docx'])
  })

  it('removes only the record of a skill that is missing locally', async () => {
    const { manager: skills } = await installBoth()
    await rm(join(skillDir, 'pdf'), { recursive: true })
    expect(await skills.uninstall({ id: 'anthropics/skills/pdf' })).toEqual({ status: 'confirm', local: 'missing' })
    expect(await skills.uninstall({ id: 'anthropics/skills/pdf', confirmed: true })).toEqual({ status: 'uninstalled' })
    expect(await entries()).toEqual([MANIFEST_FILE, 'docx'])
  })

  it('reinstalls a skill that is missing locally without asking', async () => {
    const { manager: skills } = await installBoth()
    await rm(join(skillDir, 'pdf'), { recursive: true })
    expect(await skills.install({ id: 'anthropics/skills/pdf' })).toMatchObject({ status: 'installed' })
    const { skills: listed } = await skills.list()
    expect(listed.find(entry => entry.skill.id === 'anthropics/skills/pdf')?.local).toBe('unchanged')
  })

  it('removes a symlinked skill folder without touching its target', async () => {
    const { manager: skills } = await installBoth()
    await rm(join(skillDir, 'pdf'), { recursive: true })
    await writeFile(join(outside, 'SKILL.md'), 'precious')
    await symlink(outside, join(skillDir, 'pdf'))
    await skills.uninstall({ id: 'anthropics/skills/pdf', confirmed: true, discardEdits: true })
    expect(await entries()).toEqual([MANIFEST_FILE, 'docx'])
    expect(await readFile(join(outside, 'SKILL.md'), 'utf8')).toBe('precious')
  })

  it('refuses a Skill ID that is not Managed', async () => {
    const { manager: skills } = await installBoth()
    expect(await failure(skills.uninstall({ id: 'someone/else/pdf', confirmed: true }))).toMatchObject({ code: 'not-managed' })
    expect(await entries()).toEqual([MANIFEST_FILE, 'docx', 'pdf'])
  })

  it.each([
    ['a parent path', '../../outside'],
    ['an absolute path', '/tmp'],
    ['a nested path', 'pdf/scripts'],
    ['the .system folder', '.system'],
    ['a dot-folder', '.hidden'],
    ['the Manifest', MANIFEST_FILE],
    ['another skill\'s folder', 'docx'],
  ])('refuses a tampered entry whose folder is %s', async (_, folder) => {
    const { manager: skills } = await installBoth()
    await mkdir(join(skillDir, '.system'))
    await writeFile(join(outside, 'SKILL.md'), 'precious')
    await tamper((list) => { list[1]!.folder = folder })
    const error = await failure(skills.uninstall({ id: 'anthropics/skills/pdf', confirmed: true, discardEdits: true }))
    expect(error).toBeInstanceOf(SkillManagerError)
    expect(error).toMatchObject({ code: 'unsafe-folder' })
    expect(await entries()).toEqual([MANIFEST_FILE, '.system', 'docx', 'pdf'])
    expect(await readdir(outside)).toEqual(['SKILL.md'])
  })

  it.each([
    ['a tampered folder', (list: Array<Record<string, unknown>>) => { list[1]!.folder = '../../outside' }, 'anthropics/skills/pdf'],
    ['a non-Installable Skill ID', (list: Array<Record<string, unknown>>) => { list[1]!.id = 'mintlify.com/pdf'; list[1]!.source = 'mintlify.com' }, 'mintlify.com/pdf'],
  ])('removes only the record of an entry with %s, never touching a folder', async (_, edit, id) => {
    const { manager: skills } = await installBoth()
    await writeFile(join(outside, 'SKILL.md'), 'precious')
    await tamper(edit)
    expect(await skills.uninstall({ id, recordOnly: true })).toEqual({ status: 'confirm', local: 'missing' })
    expect(await skills.uninstall({ id, confirmed: true, recordOnly: true })).toEqual({ status: 'uninstalled' })
    expect((await skills.managed()).skills.map(skill => skill.id)).toEqual(['anthropics/skills/docx'])
    expect(await entries()).toEqual([MANIFEST_FILE, 'docx', 'pdf'])
    expect(await readdir(outside)).toEqual(['SKILL.md'])
  })
})

describe('uninstall edge cases', () => {
  it('never deletes a folder that came back when only the record was to be removed', async () => {
    const { manager: skills } = await installBoth()
    expect(await skills.uninstall({ id: 'anthropics/skills/pdf', confirmed: true, recordOnly: true })).toEqual({ status: 'confirm', local: 'unchanged' })
    expect(await entries()).toEqual([MANIFEST_FILE, 'docx', 'pdf'])
    expect((await skills.list()).skills).toHaveLength(2)
  })

  it.skipIf(process.getuid?.() === 0)('lists an unreadable folder as unreadable without hiding the others, and needs edits acknowledged', async () => {
    const { manager: skills } = await installBoth()
    await chmod(join(skillDir, 'pdf', 'scripts'), 0o000)
    try {
      const { skills: listed } = await skills.list()
      expect(listed.map(entry => entry.local)).toEqual(['unchanged', 'unreadable'])
      expect(await skills.uninstall({ id: 'anthropics/skills/pdf', confirmed: true })).toEqual({ status: 'confirm', local: 'unreadable' })
    } finally {
      await chmod(join(skillDir, 'pdf', 'scripts'), 0o755)
    }
  })

  it.runIf(CASE_INSENSITIVE)('refuses to delete a folder two records resolve to', async () => {
    const { manager: skills } = await installBoth()
    await tamper((list) => { list.push({ ...list[1], id: 'someone/else/PDF', folder: 'PDF' }) })
    expect(await failure(skills.uninstall({ id: 'anthropics/skills/pdf', confirmed: true }))).toMatchObject({ code: 'unsafe-folder' })
    expect(await entries()).toEqual([MANIFEST_FILE, 'docx', 'pdf'])
  })

  it('asks before taking over a case alias whose folder was deleted by hand', async () => {
    const { manager: skills } = await installBoth()
    await rm(join(skillDir, 'pdf'), { recursive: true })
    const { manager: other } = manager({ 'someone/else/PDF': pdf })
    expect(await other.install({ id: 'someone/else/PDF' })).toMatchObject({ status: 'confirm', reason: 'conflict', owner: { kind: 'managed', id: 'anthropics/skills/pdf' } })
    expect((await skills.list()).skills.map(entry => entry.skill.id)).toEqual(['anthropics/skills/docx', 'anthropics/skills/pdf'])
  })
})
