/**
 * Skill Manager, Host half. Builds the Skill Manager for the DSH skill
 * directory and serves it to the browser over one exact owner-only route on
 * DSH's shared `/api` channel (ADR-0002) while Connection is running.
 */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
// Type-only: the Host `ctx.connection` merge.
import type {} from '@deepseek-ai/dsh-client-connection'
import { registerSkillManagerRoute } from './route.ts'
import { SkillManager, resolveSkillDir } from './skill-manager.ts'
import { createSkillsShClient, normalizeMirrorUrl } from './skills-sh/client.ts'

export { ROUTE_PATH } from './protocol.ts'
export type { SkillManagerInfo } from './protocol.ts'
export { SkillManager, resolveSkillDir } from './skill-manager.ts'
export { createSkillManagerRoute, registerSkillManagerRoute } from './route.ts'
export { SkillsShError, type SkillsShErrorKind } from './skills-sh/client.ts'

/** Cordis plugin name. */
export const name = 'dsh-skill-manager'

/** Plugin options, stored by DSH in the profile. */
export interface Config {
  /** Optional skills.sh mirror or proxy base URL; blank means the official hosts. */
  readonly mirrorUrl: string
}

export const Config: z<Partial<Config>, Config> = z.object({
  mirrorUrl: z.string().role('link').default('')
    .description('Optional skills.sh mirror or proxy base URL (http or https). Leave blank to use skills.sh and www.skills.sh.'),
})

/**
 * Build the Skill Manager for a config.
 * @param config - validated plugin options.
 * @param env - environment to resolve `DSH_HOME` from.
 * An unusable mirror URL never stops the plugin from loading: the official
 * hosts are used instead, and the Settings page shows why.
 * @returns the manager over the DSH skill directory.
 */
export function createSkillManager(config: Config, env: Record<string, string | undefined> = process.env): SkillManager {
  const skillDir = resolveSkillDir(env)
  let mirrorUrl: string | undefined
  try {
    mirrorUrl = normalizeMirrorUrl(config.mirrorUrl)
  } catch (error: unknown) {
    const mirrorError = error instanceof Error ? error.message : String(error)
    return new SkillManager({ skillDir, skillsSh: createSkillsShClient(), mirrorError })
  }
  return new SkillManager({ skillDir, skillsSh: createSkillsShClient({ mirrorUrl }) })
}

/**
 * Register the route whenever Connection is available, so the plugin also
 * loads harmlessly in profiles without the WebUI.
 * @param ctx - Host plugin context.
 * @param config - plugin options.
 */
export function apply(ctx: Context, config: Config): void {
  const manager = createSkillManager(config)
  // Silent checks run whether or not the WebUI is open; their results wait on the Host.
  ctx.effect(() => manager.startBackgroundChecks(), 'skill-manager: background update checks')
  ctx.inject(['connection'], (scope) => {
    // Own the route's lifetime explicitly: Connection's registry records the
    // route against its own context, so unloading this plugin must remove it.
    scope.effect(() => registerSkillManagerRoute(scope.connection.fetch, manager), 'skill-manager: /api route')
  })
}
