import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveSkillDir } from '../src/skill-manager.ts'

const HOME_A = resolve('/srv/dsh-a')
const HOME_B = resolve('/srv/dsh-b')
const DEFAULT_HOME = join(homedir(), '.dsh')

describe('resolveSkillDir', () => {
  it('uses DSH_HOME when no provider configures a home', () => {
    expect(resolveSkillDir([undefined], { DSH_HOME: HOME_A })).toEqual({ status: 'ok', skillDir: join(HOME_A, 'skills') })
  })

  it('falls back to ~/.dsh when DSH_HOME is unset or blank', () => {
    expect(resolveSkillDir([undefined], {})).toEqual({ status: 'ok', skillDir: join(DEFAULT_HOME, 'skills') })
    expect(resolveSkillDir([undefined], { DSH_HOME: '   ' })).toEqual({ status: 'ok', skillDir: join(DEFAULT_HOME, 'skills') })
  })

  it('expands a leading ~ in DSH_HOME', () => {
    expect(resolveSkillDir([undefined], { DSH_HOME: '~/custom-dsh' }))
      .toEqual({ status: 'ok', skillDir: join(homedir(), 'custom-dsh', 'skills') })
  })

  it('uses the home the skill-filesystem provider is configured with, over DSH_HOME', () => {
    expect(resolveSkillDir([HOME_B], { DSH_HOME: HOME_A })).toEqual({ status: 'ok', skillDir: join(HOME_B, 'skills') })
  })

  it('accepts several providers that resolve to the same home', () => {
    expect(resolveSkillDir([HOME_A, undefined], { DSH_HOME: HOME_A })).toEqual({ status: 'ok', skillDir: join(HOME_A, 'skills') })
  })

  it('reports providers that scan different homes as unsupported instead of picking one', () => {
    expect(resolveSkillDir([HOME_A, HOME_B], {})).toEqual({
      status: 'unsupported',
      reason: 'conflicting-dsh-homes',
      skillDirs: [join(HOME_A, 'skills'), join(HOME_B, 'skills')],
    })
  })

  it('uses the default home when no provider is active', () => {
    expect(resolveSkillDir([], { DSH_HOME: HOME_A })).toEqual({ status: 'ok', skillDir: join(HOME_A, 'skills') })
  })
})
