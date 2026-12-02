#!/usr/bin/env node
// Fail when the committed lib/ differs from a fresh build. Git installs of the
// plugin run no build step, so lib/ must always match src/.
import { execFileSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' })

// Run tsdown's JS entry with this Node binary: the node_modules/.bin shim is a
// shell script on POSIX and a .cmd file on Windows, which execFileSync cannot share.
const require = createRequire(import.meta.url)
const manifestPath = require.resolve('tsdown/package.json')
const { bin } = require(manifestPath)
const cli = join(dirname(manifestPath), typeof bin === 'string' ? bin : bin.tsdown)

rmSync('lib', { recursive: true, force: true })
execFileSync(process.execPath, [cli], { stdio: 'inherit' })
const status = git('status', '--porcelain', '--untracked-files=all', '--', 'lib')
if (status.trim() !== '') {
  console.error(`check:build: lib/ differs from a fresh build. Run \`pnpm build\` and commit lib/.\n${status}`)
  console.error(git('diff', '--stat', '--', 'lib'))
  process.exit(1)
}
console.log('check:build: lib/ matches a fresh build.')
