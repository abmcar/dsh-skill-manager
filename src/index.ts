/**
 * Skill Manager, Host half. Builds the Skill Manager for the DSH skill
 * directory and serves it to the browser over one owner-only Connection RPC
 * channel while the Web server is running.
 */
import type { Context } from '@deepseek-ai/cordis'
// Type-only: the Host `ctx.connection` merge.
import type {} from '@deepseek-ai/dsh-client-connection'
import { RPC_CHANNEL } from './protocol.ts'
import { createRpcHandler } from './rpc.ts'
import { SkillManager, resolveSkillDir } from './skill-manager.ts'

export { RPC_CHANNEL } from './protocol.ts'
export type { SkillManagerInfo } from './protocol.ts'
export { SkillManager, resolveSkillDir } from './skill-manager.ts'
export { createRpcHandler } from './rpc.ts'

/** Cordis plugin name. */
export const name = 'dsh-skill-manager'

/**
 * Register the RPC channel whenever Connection and the Web server are both
 * available, so the plugin also loads harmlessly in profiles without the WebUI.
 * @param ctx - Host plugin context.
 */
export function apply(ctx: Context): void {
  const manager = new SkillManager({ skillDir: resolveSkillDir() })
  ctx.inject(['connection', 'webServer'], (scope) => {
    scope.connection.rpc.handle(RPC_CHANNEL, createRpcHandler(manager))
  })
}
