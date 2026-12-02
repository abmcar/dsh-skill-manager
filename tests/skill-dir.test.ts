import { homedir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveSkillDir } from '../src/skill-manager.ts'

describe('resolveSkillDir', () => {
  it('uses DSH_HOME when it is set', () => {
    expect(resolveSkillDir({ DSH_HOME: '/srv/dsh-home' })).toBe('/srv/dsh-home/skills')
  })

  it('falls back to ~/.dsh when DSH_HOME is unset', () => {
    expect(resolveSkillDir({})).toBe(join(homedir(), '.dsh', 'skills'))
  })

  it('treats a blank DSH_HOME as unset', () => {
    expect(resolveSkillDir({ DSH_HOME: '   ' })).toBe(join(homedir(), '.dsh', 'skills'))
  })

  it('expands a leading ~ in DSH_HOME', () => {
    expect(resolveSkillDir({ DSH_HOME: '~/custom-dsh' })).toBe(join(homedir(), 'custom-dsh', 'skills'))
  })
})
