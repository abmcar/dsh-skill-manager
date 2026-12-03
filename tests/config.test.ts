import { describe, expect, it } from 'vitest'
import { Config, createSkillManager } from '../src/index.ts'

describe('plugin config', () => {
  it('defaults to no mirror', () => {
    expect(Config({})).toMatchObject({ mirrorUrl: '' })
  })

  it('keeps a configured mirror', () => {
    expect(Config({ mirrorUrl: 'https://mirror.example.com' })).toMatchObject({ mirrorUrl: 'https://mirror.example.com' })
  })

  it.each([
    ['a non-http scheme', 'ftp://mirror.example.com'],
    ['a missing scheme', 'mirror.example.com'],
    ['a query string', 'https://mirror.example.com/?a=1'],
  ])('still loads with an unusable mirror (%s), using skills.sh and reporting why', (_, mirrorUrl) => {
    const manager = createSkillManager({ mirrorUrl }, { DSH_HOME: '/srv/dsh' })
    expect(manager.info()).toEqual({ skillDir: '/srv/dsh/skills', mirrorError: expect.stringMatching(/mirror URL/) })
  })

  it('builds a manager over the DSH skill directory', () => {
    const manager = createSkillManager({ mirrorUrl: '' }, { DSH_HOME: '/srv/dsh' })
    expect(manager.info()).toEqual({ skillDir: '/srv/dsh/skills' })
  })
})
