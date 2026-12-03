/**
 * A temporary DSH skill directory and a fake skills.sh download endpoint for
 * Skill Manager tests. Importing this module registers the per-test setup and
 * teardown; the exported bindings are live.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach } from 'vitest'
import { MANIFEST_FILE } from '../../src/manifest.ts'
import { SkillManager } from '../../src/skill-manager.ts'
import { createSkillsShClient } from '../../src/skills-sh/client.ts'

/** Whether the temp disk folds case (macOS, Windows), probed once. */
export const CASE_INSENSITIVE = (() => {
  const probe = mkdtempSync(join(tmpdir(), 'skill-manager-case-'))
  try {
    mkdirSync(join(probe, 'A'))
    return existsSync(join(probe, 'a'))
  } finally {
    rmSync(probe, { recursive: true, force: true })
  }
})()

export const SKILL_MD = '---\nname: pdf\ndescription: Work with PDFs\n---\n# PDF\n'

export interface FakeFile { readonly path: unknown; readonly contents: unknown }

export let root: string
export let skillDir: string
export let outside: string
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
export function fakeDownloads(snapshots: Record<string, { files: FakeFile[]; hash: string } | number | (() => Response)>) {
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

export const now = () => new Date(Date.UTC(2026, 11, 2, 12, 0, clock++))

export function manager(snapshots: Parameters<typeof fakeDownloads>[0]) {
  const { skillsSh, urls } = fakeDownloads(snapshots)
  return { manager: new SkillManager({ skillDir, skillsSh, now }), urls }
}

export const pdf = { files: [{ path: 'SKILL.md', contents: SKILL_MD }, { path: 'scripts/fill.py', contents: 'print(1)\n' }], hash: 'snap-1' }

export async function readManifest(): Promise<unknown> {
  return JSON.parse(await readFile(join(skillDir, MANIFEST_FILE), 'utf8')) as unknown
}

/** Every entry of the skill directory, so a test can prove nothing extra was left behind. */
export async function entries(dir = skillDir): Promise<string[]> {
  return (await readdir(dir)).sort()
}

