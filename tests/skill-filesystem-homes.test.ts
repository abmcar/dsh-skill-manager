import { describe, expect, it } from 'vitest'
import { skillFilesystemHomes, type LoaderEntryLike, type LoaderLike } from '../src/skill-filesystem-homes.ts'

const PROVIDER = '@deepseek-ai/dsh-skill-filesystem'

function entry(name: string, config: unknown, extra: { disabled?: boolean, effectiveConfig?: unknown } = {}): LoaderEntryLike {
  return {
    options: { name, config },
    disabled: extra.disabled ?? false,
    fiber: 'effectiveConfig' in extra ? { effectiveConfig: extra.effectiveConfig } : undefined,
  }
}

function loader(...entries: LoaderEntryLike[]): LoaderLike {
  return { entries: () => entries }
}

/** An agent preset row whose composition nests provider rows, as DSH 0.2.2-rc.5's web profile does. */
function preset(rows: unknown[], extra: { disabled?: boolean } = {}): LoaderEntryLike {
  return entry('@deepseek-ai/dsh-agent-preset', { id: 'standard', plugins: rows }, extra)
}

describe('skillFilesystemHomes', () => {
  it('reads a mounted top-level provider from its effective config', () => {
    expect(skillFilesystemHomes(loader(
      entry(PROVIDER, { dshHome: { __jsExpr: 'ctx.x' } }, { effectiveConfig: { dshHome: '/srv/a' } }),
    ))).toEqual({ homes: ['/srv/a'], unresolvable: false })
  })

  it('reads provider rows nested in agent preset compositions', () => {
    expect(skillFilesystemHomes(loader(preset([
      { id: 'tool-bash', name: '@deepseek-ai/dsh-tool-bash' },
      { id: 'skill-filesystem', name: PROVIDER, config: { customSkillDirs: ['/x'] } },
      { id: 'group', name: 'cordis:group', config: [{ id: 'skill-filesystem', name: PROVIDER, config: { dshHome: '/srv/b' } }] },
    ])))).toEqual({ homes: [undefined, '/srv/b'], unresolvable: false })
  })

  it('ignores disabled providers, disabled presets and providers without the default user roots', () => {
    expect(skillFilesystemHomes(loader(
      entry(PROVIDER, { dshHome: '/srv/top' }, { disabled: true }),
      preset([{ name: PROVIDER, config: { dshHome: '/srv/off-preset' } }], { disabled: true }),
      preset([
        { name: PROVIDER, disabled: true, config: { dshHome: '/srv/off-row' } },
        { name: PROVIDER, config: { dshHome: '/srv/no-defaults', includeDefaultRoots: false } },
        { name: 'cordis:group', disabled: true, config: [{ name: PROVIDER, config: { dshHome: '/srv/off-group' } }] },
      ]),
    ))).toEqual({ homes: [], unresolvable: false })
  })

  it('flags a provider whose dshHome is an expression it cannot evaluate', () => {
    expect(skillFilesystemHomes(loader(preset([
      { name: PROVIDER, config: { dshHome: { __jsExpr: "process.env.HOME + '/x'" } } },
    ])))).toEqual({ homes: [], unresolvable: true })
  })

  it('returns no homes without a Loader', () => {
    expect(skillFilesystemHomes(undefined)).toEqual({ homes: [], unresolvable: false })
  })
})
