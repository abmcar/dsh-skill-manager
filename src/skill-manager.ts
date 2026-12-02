/**
 * The Skill Manager module: owns the DSH skill directory. Later tickets grow
 * this interface (search, install, list, update, uninstall); the Host route
 * stays a thin dispatch onto it (ADR-0002).
 */
import { join } from 'node:path'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import type { SkillManagerInfo } from './protocol.ts'

/** Construction options for {@link SkillManager}. */
export interface SkillManagerOptions {
  /** Absolute DSH skill directory; the only place the module may write. */
  readonly skillDir: string
}

/**
 * Resolve the DSH skill directory: `resolveDshHome()` plus `/skills`, which
 * DSH's default skill provider configuration scans. Per-profile
 * `skill-filesystem.dshHome` overrides are not followed (ADR-0003).
 * @param env - environment to read `DSH_HOME` from.
 * @returns `$DSH_HOME/skills`, or `~/.dsh/skills` when `DSH_HOME` is unset or blank.
 */
export function resolveSkillDir(env: Record<string, string | undefined> = process.env): string {
  return join(resolveDshHome(undefined, env), 'skills')
}

/** Host-side Skill Manager. */
export class SkillManager {
  readonly #skillDir: string

  constructor(options: SkillManagerOptions) {
    this.#skillDir = options.skillDir
  }

  /** @returns facts the Settings page shows about this manager. */
  info(): SkillManagerInfo {
    return { skillDir: this.#skillDir }
  }
}
