import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveSkillDir } from '../src/skill-manager.ts'

const HOME = resolve('/srv/dsh-home')
const DEFAULT_HOME = join(homedir(), '.dsh')

describe('resolveSkillDir', () => {
  it('uses DSH_HOME when it is set', () => {
    expect(resolveSkillDir({ DSH_HOME: HOME })).toBe(join(HOME, 'skills'))
  })

  it('falls back to ~/.dsh when DSH_HOME is unset', () => {
    expect(resolveSkillDir({})).toBe(join(DEFAULT_HOME, 'skills'))
  })

  it('treats a blank DSH_HOME as unset', () => {
    expect(resolveSkillDir({ DSH_HOME: '   ' })).toBe(join(DEFAULT_HOME, 'skills'))
  })

  it('expands a leading ~ in DSH_HOME', () => {
    expect(resolveSkillDir({ DSH_HOME: '~/custom-dsh' })).toBe(join(homedir(), 'custom-dsh', 'skills'))
  })
})
