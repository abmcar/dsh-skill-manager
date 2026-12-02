/**
 * Skill Manager, Host half. Builds the Skill Manager for the DSH skill
 * directory and serves it to the browser over one exact owner-only route on
 * DSH's shared `/api` channel (ADR-0002) while Connection is running.
 */
import type { Context } from '@deepseek-ai/cordis'
// Type-only: the Host `ctx.connection` merge.
import type {} from '@deepseek-ai/dsh-client-connection'
import { registerSkillManagerRoute } from './route.ts'
import { skillFilesystemHomes, type LoaderLike } from './skill-filesystem-homes.ts'
import { SkillManager, resolveSkillDir } from './skill-manager.ts'

export { ROUTE_PATH } from './protocol.ts'
export type { SkillManagerInfo } from './protocol.ts'
export { SkillManager, resolveSkillDir } from './skill-manager.ts'
export { createSkillManagerRoute, registerSkillManagerRoute } from './route.ts'

/** Cordis plugin name. */
export const name = 'dsh-skill-manager'

/**
 * Register the route whenever Connection is available, so the plugin also
 * loads harmlessly in profiles without the WebUI.
 * @param ctx - Host plugin context.
 */
export function apply(ctx: Context): void {
  // Resolved per call: the skill providers can mount, restart or change config after this plugin.
  const manager = new SkillManager({
    skillDir: () => resolveSkillDir(skillFilesystemHomes(ctx.get('loader') as LoaderLike | undefined)),
  })
  ctx.inject(['connection'], (scope) => {
    // Own the route's lifetime explicitly: Connection's registry records the
    // route against its own context, so unloading this plugin must remove it.
    scope.effect(() => registerSkillManagerRoute(scope.connection.fetch, manager), 'skill-manager: /api route')
  })
}
