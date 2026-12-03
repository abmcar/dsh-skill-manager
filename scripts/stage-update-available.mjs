#!/usr/bin/env node
// Stage an "Update available" case for the demo: rewrite one Managed skill's
// recorded Snapshot hash in the Manifest so the next update check sees
// skills.sh serving a different Snapshot. The skill's files are untouched, so
// it still reads as "Not modified", and updating it restores the real hash.
//
// Usage: node scripts/stage-update-available.mjs <skill-id>
// Reads $DSH_HOME/skills/.skill-manager.json (default ~/.dsh/skills).
import { createHash } from 'node:crypto'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

const id = process.argv[2]
if (id === undefined) {
  console.error('usage: node scripts/stage-update-available.mjs <skill-id>')
  process.exit(2)
}
const dshHome = process.env.DSH_HOME !== undefined && process.env.DSH_HOME !== '' ? process.env.DSH_HOME : join(homedir(), '.dsh')
const file = join(dshHome, 'skills', '.skill-manager.json')
const manifest = JSON.parse(await readFile(file, 'utf8'))
const skill = manifest.skills.find(entry => entry.id === id)
if (skill === undefined) {
  console.error(`${id} is not a Managed skill. Managed: ${manifest.skills.map(entry => entry.id).join(', ') || '(none)'}`)
  process.exit(1)
}
const before = skill.snapshotHash
skill.snapshotHash = createHash('sha256').update(`stale snapshot of ${id}`).digest('hex')
const temp = `${file}.stage.tmp`
await writeFile(temp, `${JSON.stringify(manifest, null, 2)}\n`)
await rename(temp, file)
console.log(`${id}: recorded Snapshot hash ${before.slice(0, 12)}… → ${skill.snapshotHash.slice(0, 12)}…`)
console.log('Run "Check for updates" in Settings → Skill Manager to see "Update available".')
