import { describe, expect, it } from 'vitest'
import { skillFilesystemHomes, type LoaderLike } from '../src/skill-filesystem-homes.ts'

function entry(name: string, config: unknown, extra: { disabled?: boolean, fiber?: boolean } = {}) {
  return {
    options: { name },
    disabled: extra.disabled ?? false,
    fiber: extra.fiber === false ? undefined : { effectiveConfig: config },
  }
}

const PROVIDER = '@deepseek-ai/dsh-skill-filesystem'

describe('skillFilesystemHomes', () => {
  it('reads the configured dshHome of every active skill-filesystem provider', () => {
    const loader: LoaderLike = {
      entries: () => [
        entry(PROVIDER, { dshHome: '/srv/a' }),
        entry(PROVIDER, {}),
        entry('@deepseek-ai/dsh-tool-skill', { dshHome: '/elsewhere' }),
      ],
    }
    expect(skillFilesystemHomes(loader)).toEqual(['/srv/a', undefined])
  })

  it('ignores disabled and unmounted providers', () => {
    const loader: LoaderLike = {
      entries: () => [
        entry(PROVIDER, { dshHome: '/srv/disabled' }, { disabled: true }),
        entry(PROVIDER, { dshHome: '/srv/unmounted' }, { fiber: false }),
      ],
    }
    expect(skillFilesystemHomes(loader)).toEqual([])
  })

  it('ignores providers that do not scan the default user roots', () => {
    const loader: LoaderLike = { entries: () => [entry(PROVIDER, { dshHome: '/srv/x', includeDefaultRoots: false })] }
    expect(skillFilesystemHomes(loader)).toEqual([])
  })

  it('returns no homes without a Loader', () => {
    expect(skillFilesystemHomes(undefined)).toEqual([])
  })
})
