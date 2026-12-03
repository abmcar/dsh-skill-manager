#!/usr/bin/env node
// Fail when the committed lib/ differs from a fresh build. Git installs of the
// plugin run no build step, so lib/ must always match src/.
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' })

// Run tsdown's JS entry with this Node binary: the node_modules/.bin shim is a
// shell script on POSIX and a .cmd file on Windows, which execFileSync cannot share.
const require = createRequire(import.meta.url)
const manifestPath = require.resolve('tsdown/package.json')
const { bin } = require(manifestPath)
const binPath = typeof bin === 'string' ? bin : bin?.tsdown
if (typeof binPath !== 'string') {
  console.error(`check:build: cannot find the "tsdown" bin entry in ${manifestPath} (bin: ${JSON.stringify(bin)}).`)
  process.exit(1)
}
const cli = join(dirname(manifestPath), binPath)

// Keep a copy of the current lib/ so a failed build does not leave it deleted.
const backup = mkdtempSync(join(tmpdir(), 'dsh-skill-manager-lib-'))
const hadLib = existsSync('lib')
if (hadLib) cpSync('lib', backup, { recursive: true })
try {
  rmSync('lib', { recursive: true, force: true })
  execFileSync(process.execPath, [cli], { stdio: 'inherit' })
} catch (error) {
  rmSync('lib', { recursive: true, force: true })
  if (hadLib) cpSync(backup, 'lib', { recursive: true })
  console.error('check:build: the build failed; lib/ was restored to its previous contents.')
  process.exitCode = 1
  throw error
} finally {
  rmSync(backup, { recursive: true, force: true })
}

const status = git('status', '--porcelain', '--untracked-files=all', '--', 'lib')
if (status.trim() !== '') {
  console.error(`check:build: lib/ differs from a fresh build. Run \`pnpm build\` and commit lib/.\n${status}`)
  console.error(git('diff', '--stat', '--', 'lib'))
  process.exit(1)
}
console.log('check:build: lib/ matches a fresh build.')
