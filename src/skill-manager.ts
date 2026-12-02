/**
 * The Skill Manager module: owns the DSH skill directory and talks to
 * skills.sh. Later tickets grow this interface (install, list, update,
 * uninstall); the Host route
 * stays a thin dispatch onto it (ADR-0002).
 */
import { join } from 'node:path'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import type { SearchResponse, SkillDescription, SkillManagerInfo } from './protocol.ts'
import { describeSkill, searchSkills } from './skills-sh/api.ts'
import { createSkillsShClient, type SkillsShClient } from './skills-sh/client.ts'

/** Construction options for {@link SkillManager}. */
export interface SkillManagerOptions {
  /** Absolute DSH skill directory; the only place the module may write. */
  readonly skillDir: string
  /** The network client for every skills.sh call; defaults to the official hosts. */
  readonly skillsSh?: SkillsShClient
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
  readonly #skillsSh: SkillsShClient

  constructor(options: SkillManagerOptions) {
    this.#skillDir = options.skillDir
    this.#skillsSh = options.skillsSh ?? createSkillsShClient()
  }

  /** @returns facts the Settings page shows about this manager. */
  info(): SkillManagerInfo {
    return { skillDir: this.#skillDir }
  }

  /**
   * Search skills.sh by keyword.
   * @param query - keyword of at least 2 characters (after trimming).
   * @param signal - aborts the request.
   * @returns up to 100 results.
   * @throws {SkillsShError} with a typed kind when skills.sh fails.
   */
  search(query: string, signal?: AbortSignal): Promise<SearchResponse> {
    return searchSkills(this.#skillsSh, query, signal)
  }

  /**
   * Read a skill's description and install count from its skills.sh page.
   * @param id - an Installable Skill ID.
   * @param signal - aborts the request.
   * @throws {SkillsShError} with a typed kind when skills.sh fails.
   */
  describe(id: string, signal?: AbortSignal): Promise<SkillDescription> {
    return describeSkill(this.#skillsSh, id, signal)
  }
}
