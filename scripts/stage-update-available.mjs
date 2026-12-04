#!/usr/bin/env node
// Stage an "Update available" case for the demo: rewrite one Managed skill's
// recorded Snapshot hash in the Manifest so the next update check sees
// skills.sh serving a different Snapshot. The skill's files are untouched, so
// it still reads as "Not modified", and updating it restores the real hash.
//
// Usage: node scripts/stage-update-available.mjs <skill-id>
// Reads $DSH_HOME/skills/.skill-manager.json (default ~/.dsh/skills).
import { createHash, randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'

const id = process.argv[2]
if (id === undefined) {
  console.error('usage: node scripts/stage-update-available.mjs <skill-id>')
  process.exit(2)
}
// The same resolution the plugin uses for the DSH skill directory (ADR-0003).
const dshHome = resolveDshHome(undefined, process.env)
const file = join(dshHome, 'skills', '.skill-manager.json')
const manifest = JSON.parse(await readFile(file, 'utf8'))
const skill = manifest.skills.find(entry => entry.id === id)
if (skill === undefined) {
  console.error(`${id} is not a Managed skill. Managed: ${manifest.skills.map(entry => entry.id).join(', ') || '(none)'}`)
  process.exit(1)
}
const before = skill.snapshotHash
skill.snapshotHash = createHash('sha256').update(`stale snapshot of ${id}`).digest('hex')
// A unique sibling created exclusively, as writeManifest does: never truncates or follows an existing file.
const temp = `${file}.${randomUUID()}.stage.tmp`
try {
  await writeFile(temp, `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' })
  await rename(temp, file)
} catch (error) {
  await rm(temp, { force: true })
  throw error
}
console.log(`${id}: recorded Snapshot hash ${before.slice(0, 12)}… → ${skill.snapshotHash.slice(0, 12)}…`)
console.log('Run 检查更新 (Check for updates) in Settings → 技能 (Skills) to see 有更新 (Update available).')
