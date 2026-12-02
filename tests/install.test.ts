import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MANIFEST_FILE } from '../src/manifest.ts'
import { SkillManager, SkillManagerError } from '../src/skill-manager.ts'
import { SkillsShError, createSkillsShClient } from '../src/skills-sh/client.ts'

/** Whether the temp disk folds case (macOS, Windows), probed once. */
const CASE_INSENSITIVE = (() => {
  const probe = mkdtempSync(join(tmpdir(), 'skill-manager-case-'))
  try {
    mkdirSync(join(probe, 'A'))
    return existsSync(join(probe, 'a'))
  } finally {
    rmSync(probe, { recursive: true, force: true })
  }
})()

const SKILL_MD = '---\nname: pdf\ndescription: Work with PDFs\n---\n# PDF\n'

interface FakeFile { readonly path: unknown; readonly contents: unknown }

let root: string
let skillDir: string
let outside: string
let clock = 0

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'skill-manager-install-'))
  skillDir = join(root, 'home', 'skills')
  outside = join(root, 'outside')
  await mkdir(skillDir, { recursive: true })
  await mkdir(outside)
  clock = 0
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

/** A fake skills.sh download endpoint; every request URL is recorded. */
function fakeDownloads(snapshots: Record<string, { files: FakeFile[]; hash: string } | number | (() => Response)>) {
  const urls: string[] = []
  const skillsSh = createSkillsShClient({
    maxAttempts: 1,
    sleep: async () => {},
    fetch: async (url) => {
      urls.push(url)
      const id = decodeURIComponent(new URL(url).pathname.replace(/^\/api\/download\//, ''))
      const entry = snapshots[id]
      if (entry === undefined || entry === 404) return Response.json({ error: 'not_found' }, { status: 404 })
      if (typeof entry === 'number') return Response.json({}, { status: entry })
      if (typeof entry === 'function') return entry()
      return Response.json(entry)
    },
  })
  return { skillsSh, urls }
}

const now = () => new Date(Date.UTC(2026, 11, 2, 12, 0, clock++))

function manager(snapshots: Parameters<typeof fakeDownloads>[0]) {
  const { skillsSh, urls } = fakeDownloads(snapshots)
  return { manager: new SkillManager({ skillDir, skillsSh, now }), urls }
}

const pdf = { files: [{ path: 'SKILL.md', contents: SKILL_MD }, { path: 'scripts/fill.py', contents: 'print(1)\n' }], hash: 'snap-1' }

async function readManifest(): Promise<unknown> {
  return JSON.parse(await readFile(join(skillDir, MANIFEST_FILE), 'utf8')) as unknown
}

/** Every entry of the skill directory, so a test can prove nothing extra was left behind. */
async function entries(dir = skillDir): Promise<string[]> {
  return (await readdir(dir)).sort()
}

describe('install', () => {
  it('writes the Snapshot into <skillDir>/<slug> and records it in the Manifest', async () => {
    const { manager: skills, urls } = manager({ 'anthropics/skills/pdf': pdf })
    const result = await skills.install({ id: 'anthropics/skills/pdf' })

    expect(urls).toEqual(['https://www.skills.sh/api/download/anthropics/skills/pdf'])
    expect(await readFile(join(skillDir, 'pdf', 'SKILL.md'), 'utf8')).toBe(SKILL_MD)
    expect(await readFile(join(skillDir, 'pdf', 'scripts', 'fill.py'), 'utf8')).toBe('print(1)\n')
    expect(await entries()).toEqual([MANIFEST_FILE, 'pdf'])

    expect(result).toEqual({ status: 'installed', skill: expect.objectContaining({ id: 'anthropics/skills/pdf' }) })
    const manifest = await readManifest()
    expect(manifest).toEqual({
      version: 1,
      skills: [{
        id: 'anthropics/skills/pdf',
        source: 'anthropics/skills',
        folder: 'pdf',
        snapshotHash: 'snap-1',
        // Independent values from `shasum -a 256`: each file, then the sorted `<sha>  <path>` lines of a `shasum` listing.
        localHash: '65fa2087af82bf2f58ffd7368809bc642d701e398956f219d0ba8966e3e37d05',
        files: {
          'SKILL.md': 'b4ef12bcede66aba1cfc973dcb3a4428bc806f4b7e2640cfe829197e11820c0b',
          'scripts/fill.py': 'cc42155088fca5730758db72b2a5bca33112a941dfaa2d43098ec422ce4ea213',
        },
        installedAt: '2026-12-02T12:00:00.000Z',
        updatedAt: '2026-12-02T12:00:00.000Z',
      }],
    })
  })
})

const pdf2 = { files: [{ path: 'SKILL.md', contents: `${SKILL_MD}v2\n` }], hash: 'snap-2' }

async function failure(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise
  } catch (error: unknown) {
    if (error instanceof Error) return error
    throw error
  }
  throw new Error('expected the call to fail')
}

describe('reinstall', () => {
  it('asks for confirmation without downloading or touching anything', async () => {
    const first = manager({ 'anthropics/skills/pdf': pdf })
    await first.manager.install({ id: 'anthropics/skills/pdf' })
    const before = await readManifest()
    const { manager: skills, urls } = manager({ 'anthropics/skills/pdf': pdf2 })

    expect(await skills.install({ id: 'anthropics/skills/pdf' })).toEqual({ status: 'confirm', reason: 'reinstall', folder: 'pdf' })
    // A conflict intent does not stand in for a reinstall confirmation.
    expect(await skills.install({ id: 'anthropics/skills/pdf', overwrite: 'conflict' })).toEqual({ status: 'confirm', reason: 'reinstall', folder: 'pdf' })

    expect(urls).toEqual([])
    expect(await readFile(join(skillDir, 'pdf', 'SKILL.md'), 'utf8')).toBe(SKILL_MD)
    expect(await readManifest()).toEqual(before)
  })

  it('replaces the folder and keeps the first install time once confirmed', async () => {
    await manager({ 'anthropics/skills/pdf': pdf }).manager.install({ id: 'anthropics/skills/pdf' })
    const { manager: skills } = manager({ 'anthropics/skills/pdf': pdf2 })

    const result = await skills.install({ id: 'anthropics/skills/pdf', overwrite: 'reinstall' })

    expect(result).toMatchObject({ status: 'installed', skill: { snapshotHash: 'snap-2' } })
    // The old scripts/ folder is gone: the folder is replaced, not merged.
    expect((await readdir(join(skillDir, 'pdf'))).sort()).toEqual(['SKILL.md'])
    expect(await readManifest()).toMatchObject({
      skills: [{ id: 'anthropics/skills/pdf', snapshotHash: 'snap-2', installedAt: '2026-12-02T12:00:00.000Z', updatedAt: '2026-12-02T12:00:01.000Z' }],
    })
    expect(await entries()).toEqual([MANIFEST_FILE, 'pdf'])
  })

  it('reinstalls a Managed skill whose folder was deleted without asking', async () => {
    await manager({ 'anthropics/skills/pdf': pdf }).manager.install({ id: 'anthropics/skills/pdf' })
    await rm(join(skillDir, 'pdf'), { recursive: true })
    const { manager: skills } = manager({ 'anthropics/skills/pdf': pdf2 })
    expect(await skills.install({ id: 'anthropics/skills/pdf' })).toMatchObject({ status: 'installed' })
    expect(await readFile(join(skillDir, 'pdf', 'SKILL.md'), 'utf8')).toBe(`${SKILL_MD}v2\n`)
  })
})

describe('Conflict', () => {
  it('explains an unmanaged folder and leaves it alone until confirmed', async () => {
    await mkdir(join(skillDir, 'pdf'))
    await writeFile(join(skillDir, 'pdf', 'SKILL.md'), 'mine')
    const { manager: skills, urls } = manager({ 'anthropics/skills/pdf': pdf })

    const expected = { status: 'confirm', reason: 'conflict', folder: 'pdf', owner: { kind: 'unmanaged' } }
    expect(await skills.install({ id: 'anthropics/skills/pdf' })).toEqual(expected)
    expect(await skills.install({ id: 'anthropics/skills/pdf', overwrite: 'reinstall' })).toEqual(expected)
    expect(urls).toEqual([])
    expect(await readFile(join(skillDir, 'pdf', 'SKILL.md'), 'utf8')).toBe('mine')
    expect(await entries()).toEqual(['pdf'])

    expect(await skills.install({ id: 'anthropics/skills/pdf', overwrite: 'conflict' })).toMatchObject({ status: 'installed' })
    expect(await readFile(join(skillDir, 'pdf', 'SKILL.md'), 'utf8')).toBe(SKILL_MD)
  })

  it('explains a folder owned by another Skill ID and moves ownership once confirmed', async () => {
    await manager({ 'someone/else/pdf': pdf }).manager.install({ id: 'someone/else/pdf' })
    const { manager: skills, urls } = manager({ 'anthropics/skills/pdf': pdf2 })

    expect(await skills.install({ id: 'anthropics/skills/pdf' })).toEqual({
      status: 'confirm', reason: 'conflict', folder: 'pdf', owner: { kind: 'managed', id: 'someone/else/pdf' },
    })
    expect(urls).toEqual([])

    await skills.install({ id: 'anthropics/skills/pdf', overwrite: 'conflict', owner: 'someone/else/pdf' })
    const manifest = await readManifest() as { skills: Array<{ id: string }> }
    expect(manifest.skills.map(skill => skill.id)).toEqual(['anthropics/skills/pdf'])
  })

  async function installUpperCasePdf(): Promise<void> {
    await mkdir(join(skillDir, 'PDF'))
    await manager({ 'someone/else/PDF': { files: [{ path: 'SKILL.md', contents: SKILL_MD }], hash: 'h' } }).manager.install({ id: 'someone/else/PDF', overwrite: 'conflict' })
  }

  it.runIf(CASE_INSENSITIVE)('treats a differently-cased folder as the same folder on a case-insensitive disk', async () => {
    await installUpperCasePdf()
    const { manager: skills } = manager({ 'anthropics/skills/pdf': pdf })
    expect(await skills.install({ id: 'anthropics/skills/pdf' })).toMatchObject({ status: 'confirm', reason: 'conflict', owner: { kind: 'managed', id: 'someone/else/PDF' } })
  })

  it.skipIf(CASE_INSENSITIVE)('keeps a differently-cased Managed folder apart on a case-sensitive disk', async () => {
    await installUpperCasePdf()
    const { manager: skills } = manager({ 'anthropics/skills/pdf': pdf })
    expect(await skills.install({ id: 'anthropics/skills/pdf' })).toMatchObject({ status: 'installed' })
    const manifest = await readManifest() as { skills: Array<{ id: string }> }
    expect(manifest.skills.map(skill => skill.id)).toEqual(['anthropics/skills/pdf', 'someone/else/PDF'])
    expect(await entries()).toEqual([MANIFEST_FILE, 'PDF', 'pdf'])
  })

  it('replaces a symlinked folder without writing through it or deleting its target', async () => {
    await writeFile(join(outside, 'SKILL.md'), 'precious')
    await symlink(outside, join(skillDir, 'pdf'))
    const { manager: skills } = manager({ 'anthropics/skills/pdf': pdf })

    expect(await skills.install({ id: 'anthropics/skills/pdf' })).toMatchObject({ status: 'confirm', reason: 'conflict' })
    await skills.install({ id: 'anthropics/skills/pdf', overwrite: 'conflict' })

    expect((await lstat(join(skillDir, 'pdf'))).isDirectory()).toBe(true)
    expect(await readdir(outside)).toEqual(['SKILL.md'])
    expect(await readFile(join(outside, 'SKILL.md'), 'utf8')).toBe('precious')
  })

  it.each(['.system', '.hidden', '.skill-manager.json'])('refuses the reserved folder %s even with confirmation', async (slug) => {
    await mkdir(join(skillDir, '.system'))
    const { manager: skills, urls } = manager({})
    const error = await failure(skills.install({ id: `anthropics/skills/${slug}`, overwrite: 'conflict' }))
    expect(error).toBeInstanceOf(SkillManagerError)
    expect(error).toMatchObject({ code: 'reserved-folder' })
    expect(urls).toEqual([])
    expect(await entries()).toEqual(['.system'])
  })
})

describe('path safety', () => {
  it.each([
    ['an absolute path', '/etc/evil'],
    ['a Windows drive path', 'C:/evil'],
    ['a backslash path', '..\\evil'],
    ['a .. segment', '../evil'],
    ['a nested .. segment', 'scripts/../../evil'],
    ['an empty segment', 'scripts//evil'],
    ['a . segment', './SKILL2.md'],
    ['a NUL byte', 'evil\0.md'],
    ['an NTFS stream name', 'SKILL2.md:hidden'],
  ])('rejects %s and writes nothing', async (_, path) => {
    const { manager: skills } = manager({ 'anthropics/skills/pdf': { files: [...pdf.files, { path, contents: 'x' }], hash: 'h' } })
    const error = await failure(skills.install({ id: 'anthropics/skills/pdf' }))
    expect(error.name).toBe('InvalidSnapshotError')
    expect(await entries()).toEqual([])
    expect(await readdir(outside)).toEqual([])
    expect(await readdir(join(root, 'home'))).toEqual(['skills'])
  })

  it.each([
    ['no SKILL.md', { files: [{ path: 'README.md', contents: 'x' }], hash: 'h' }],
    ['a SKILL.md without front matter', { files: [{ path: 'SKILL.md', contents: '# PDF' }], hash: 'h' }],
    ['a SKILL.md without a description', { files: [{ path: 'SKILL.md', contents: '---\nname: pdf\n---\n' }], hash: 'h' }],
    ['a SKILL.md with an invalid name', { files: [{ path: 'SKILL.md', contents: '---\nname: My PDF\ndescription: d\n---\n' }], hash: 'h' }],
    ['an unclosed front matter', { files: [{ path: 'SKILL.md', contents: '---\nname: pdf\ndescription: d\n' }], hash: 'h' }],
    ['no files', { files: [], hash: 'h' }],
    ['no hash', { files: pdf.files }],
    ['a file without text contents', { files: [{ path: 'SKILL.md', contents: 1 }], hash: 'h' }],
    ['the same path twice by case', { files: [{ path: 'SKILL.md', contents: 'a' }, { path: 'skill.md', contents: 'b' }], hash: 'h' }],
    ['a file below a file', { files: [{ path: 'SKILL.md', contents: 'a' }, { path: 'SKILL.md/x', contents: 'b' }], hash: 'h' }],
  ])('rejects a Snapshot with %s', async (_, snapshot) => {
    const { manager: skills } = manager({ 'anthropics/skills/pdf': snapshot as never })
    expect((await failure(skills.install({ id: 'anthropics/skills/pdf' }))).name).toBe('InvalidSnapshotError')
    expect(await entries()).toEqual([])
  })

  it('leaves an existing install untouched when the new Snapshot is bad', async () => {
    await manager({ 'anthropics/skills/pdf': pdf }).manager.install({ id: 'anthropics/skills/pdf' })
    const before = await readManifest()
    const { manager: skills } = manager({ 'anthropics/skills/pdf': { files: [{ path: '../x', contents: 'x' }, ...pdf.files], hash: 'h' } })
    await failure(skills.install({ id: 'anthropics/skills/pdf', overwrite: 'reinstall' }))
    expect(await readFile(join(skillDir, 'pdf', 'scripts', 'fill.py'), 'utf8')).toBe('print(1)\n')
    expect(await readManifest()).toEqual(before)
    expect(await entries()).toEqual([MANIFEST_FILE, 'pdf'])
  })

  it('replaces a symlinked Manifest instead of writing through it', async () => {
    await writeFile(join(outside, 'manifest.json'), '{"version":1,"skills":[]}')
    await symlink(join(outside, 'manifest.json'), join(skillDir, MANIFEST_FILE))
    await manager({ 'anthropics/skills/pdf': pdf }).manager.install({ id: 'anthropics/skills/pdf' })
    expect(await readFile(join(outside, 'manifest.json'), 'utf8')).toBe('{"version":1,"skills":[]}')
    expect((await lstat(join(skillDir, MANIFEST_FILE))).isSymbolicLink()).toBe(false)
  })
})

describe('install failures', () => {
  it('reports Source gone as a not-found error and writes nothing', async () => {
    const { manager: skills } = manager({ 'anthropics/skills/pdf': 404 })
    const error = await failure(skills.install({ id: 'anthropics/skills/pdf' }))
    expect(error).toBeInstanceOf(SkillsShError)
    expect(error).toMatchObject({ kind: 'not-found' })
    expect(await entries()).toEqual([])
  })

  it('writes nothing when the network fails', async () => {
    const { manager: skills } = manager({ 'anthropics/skills/pdf': 503 })
    expect(await failure(skills.install({ id: 'anthropics/skills/pdf' }))).toMatchObject({ kind: 'network' })
    expect(await entries()).toEqual([])
  })

  it('refuses a Skill ID that is not Installable without a request', async () => {
    const { manager: skills, urls } = manager({})
    expect(await failure(skills.install({ id: 'mintlify.com/mintlify' }))).toBeInstanceOf(RangeError)
    expect(urls).toEqual([])
  })

  it('does not swap anything in once the caller has aborted', async () => {
    const controller = new AbortController()
    const { skillsSh } = fakeDownloads({ 'anthropics/skills/pdf': () => { controller.abort(); return Response.json(pdf) } })
    const skills = new SkillManager({ skillDir, skillsSh, now })
    await failure(skills.install({ id: 'anthropics/skills/pdf' }, controller.signal))
    expect(await entries()).toEqual([])
  })

  it('creates a missing DSH skill directory', async () => {
    await rm(skillDir, { recursive: true })
    await manager({ 'anthropics/skills/pdf': pdf }).manager.install({ id: 'anthropics/skills/pdf' })
    expect(await entries()).toEqual([MANIFEST_FILE, 'pdf'])
  })

  it('refuses to guess over a corrupt Manifest', async () => {
    await writeFile(join(skillDir, MANIFEST_FILE), '{oops')
    const { manager: skills, urls } = manager({ 'anthropics/skills/pdf': pdf })
    expect((await failure(skills.install({ id: 'anthropics/skills/pdf' }))).name).toBe('ManifestError')
    expect(urls).toEqual([])
    expect(await readFile(join(skillDir, MANIFEST_FILE), 'utf8')).toBe('{oops')
  })
})

describe('managed', () => {
  it('lists the Manifest, empty before anything is installed', async () => {
    const { manager: skills } = manager({ 'anthropics/skills/pdf': pdf })
    expect(await skills.managed()).toEqual({ skills: [] })
    await skills.install({ id: 'anthropics/skills/pdf' })
    expect(await skills.managed()).toMatchObject({ skills: [{ id: 'anthropics/skills/pdf', folder: 'pdf' }] })
  })

  it('serializes concurrent installs of the same skill', async () => {
    const { manager: skills } = manager({ 'anthropics/skills/pdf': pdf })
    const results = await Promise.all([skills.install({ id: 'anthropics/skills/pdf' }), skills.install({ id: 'anthropics/skills/pdf' })])
    expect(results.map(result => result.status)).toEqual(['installed', 'confirm'])
  })
})

describe('confirmations stay bound to what the user saw', () => {
  it('asks again when the Managed owner changed since the Conflict was confirmed', async () => {
    await manager({ 'first/repo/pdf': pdf }).manager.install({ id: 'first/repo/pdf' })
    // Another tab replaced the owner after this tab's dialog named first/repo/pdf.
    await manager({ 'second/repo/pdf': pdf }).manager.install({ id: 'second/repo/pdf', overwrite: 'conflict', owner: 'first/repo/pdf' })
    const { manager: skills, urls } = manager({ 'anthropics/skills/pdf': pdf2 })

    expect(await skills.install({ id: 'anthropics/skills/pdf', overwrite: 'conflict', owner: 'first/repo/pdf' })).toEqual({
      status: 'confirm', reason: 'conflict', folder: 'pdf', owner: { kind: 'managed', id: 'second/repo/pdf' },
    })
    expect(urls).toEqual([])
    expect(await readFile(join(skillDir, 'pdf', 'SKILL.md'), 'utf8')).toBe(SKILL_MD)
  })

  it('does not take an unmanaged-folder confirmation as consent to replace a Managed skill', async () => {
    await manager({ 'first/repo/pdf': pdf }).manager.install({ id: 'first/repo/pdf' })
    const { manager: skills } = manager({ 'anthropics/skills/pdf': pdf2 })
    expect(await skills.install({ id: 'anthropics/skills/pdf', overwrite: 'conflict' })).toMatchObject({ status: 'confirm', owner: { kind: 'managed' } })
  })

  it('leaves a folder that appeared during the download alone and asks first', async () => {
    const { skillsSh } = fakeDownloads({
      'anthropics/skills/pdf': () => {
        // Another tool creates the folder while the Snapshot is in flight.
        mkdirSync(join(skillDir, 'pdf'))
        writeFileSync(join(skillDir, 'pdf', 'SKILL.md'), 'theirs')
        return Response.json(pdf)
      },
    })
    const skills = new SkillManager({ skillDir, skillsSh, now })
    const result = await skills.install({ id: 'anthropics/skills/pdf' })
    expect(result).toEqual({ status: 'confirm', reason: 'conflict', folder: 'pdf', owner: { kind: 'unmanaged' } })
    expect(await readFile(join(skillDir, 'pdf', 'SKILL.md'), 'utf8')).toBe('theirs')
    expect(await entries()).toEqual(['pdf'])
  })
})

describe('Local content hash', () => {
  it('counts a file named __proto__ like any other', async () => {
    const { manager: skills } = manager({ 'anthropics/skills/pdf': { files: [...pdf.files, { path: '__proto__', contents: 'x' }], hash: 'h' } })
    const result = await skills.install({ id: 'anthropics/skills/pdf' })
    expect(result.status === 'installed' && Object.keys(result.skill.files).sort()).toEqual(['SKILL.md', '__proto__', 'scripts/fill.py'])
    const manifest = await readManifest() as { skills: Array<{ files: object }> }
    expect(Object.keys(manifest.skills[0]?.files ?? {}).sort()).toEqual(['SKILL.md', '__proto__', 'scripts/fill.py'])
  })
})
