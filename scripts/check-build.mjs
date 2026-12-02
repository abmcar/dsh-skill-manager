#!/usr/bin/env node
// Fail when the committed lib/ differs from a fresh build. Git installs of the
// plugin run no build step, so lib/ must always match src/.
import { execFileSync } from 'node:child_process'
import { rmSync } from 'node:fs'

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' })

rmSync('lib', { recursive: true, force: true })
execFileSync('node_modules/.bin/tsdown', [], { stdio: 'inherit' })
const status = git('status', '--porcelain', '--untracked-files=all', '--', 'lib')
if (status.trim() !== '') {
  console.error(`check:build: lib/ differs from a fresh build. Run \`pnpm build\` and commit lib/.\n${status}`)
  console.error(git('diff', '--stat', '--', 'lib'))
  process.exit(1)
}
console.log('check:build: lib/ matches a fresh build.')
