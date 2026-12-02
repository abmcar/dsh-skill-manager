/**
 * The Skill Manager module: owns the DSH skill directory. Later tickets grow
 * this interface (search, install, list, update, uninstall); the Host route
 * stays a thin dispatch onto it (ADR-0002).
 */
import { join } from 'node:path'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import type { SkillManagerInfo } from './protocol.ts'
import type { ProviderHomes } from './skill-filesystem-homes.ts'

/** Where the DSH skill directory is, as far as the plugin can tell. */
export type SkillDirResolution = SkillManagerInfo

/** Construction options for {@link SkillManager}. */
export interface SkillManagerOptions {
  /**
   * Resolve the DSH skill directory now. Called per use, because the skill
   * providers whose configuration decides it can mount after this plugin.
   */
  readonly skillDir: () => SkillDirResolution
}

/**
 * Resolve the DSH skill directory the way DSH 0.2.2-rc.5's skill-filesystem
 * providers do: each scans `resolveDshHome(config.dshHome) + /skills`.
 * @param providers - the `dshHome` of every configured provider that scans the user roots.
 * @param env - environment to read `DSH_HOME` from.
 * @returns the single directory every provider scans, or `unsupported` when
 *   they disagree or a home cannot be evaluated.
 */
export function resolveSkillDir(
  providers: ProviderHomes,
  env: Record<string, string | undefined> = process.env,
): SkillDirResolution {
  const homes = providers.homes.length === 0 && !providers.unresolvable ? [undefined] : providers.homes
  const skillDirs = [...new Set(homes.map(home => join(resolveDshHome(home, env), 'skills')))].sort()
  const [only] = skillDirs
  if (providers.unresolvable) return { status: 'unsupported', reason: 'unresolvable-dsh-home', skillDirs }
  if (skillDirs.length === 1 && only !== undefined) return { status: 'ok', skillDir: only }
  return { status: 'unsupported', reason: 'conflicting-dsh-homes', skillDirs }
}

/** Host-side Skill Manager. */
export class SkillManager {
  readonly #skillDir: () => SkillDirResolution

  constructor(options: SkillManagerOptions) {
    this.#skillDir = options.skillDir
  }

  /** @returns facts the Settings page shows about this manager. */
  info(): SkillManagerInfo {
    return this.#skillDir()
  }
}
