import { describe, expect, it } from 'vitest'
import { Config, createSkillManager } from '../src/index.ts'

describe('plugin config', () => {
  it('defaults to no mirror', () => {
    expect(Config({})).toMatchObject({ mirrorUrl: '' })
  })

  it('keeps a configured mirror', () => {
    expect(Config({ mirrorUrl: 'https://mirror.example.com' })).toMatchObject({ mirrorUrl: 'https://mirror.example.com' })
  })

  it('refuses to start with an unusable mirror', () => {
    expect(() => createSkillManager({ mirrorUrl: 'ftp://mirror.example.com' }, {})).toThrow(/mirror/)
  })

  it('builds a manager over the DSH skill directory', () => {
    const manager = createSkillManager({ mirrorUrl: '' }, { DSH_HOME: '/srv/dsh' })
    expect(manager.info()).toEqual({ skillDir: '/srv/dsh/skills' })
  })
})
