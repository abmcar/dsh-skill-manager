/**
 * Skill Manager, browser half. Registers the "Skill Manager" page in the DSH
 * Settings panel and binds it to the plugin's Host route.
 */
import type { Context } from '@deepseek-ai/cordis'
// Type-only: the settings SlotMap merge (the 'settings.section' entry).
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: the ctx.slots merge.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: the ctx.locale merge.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { en, zh, type SkillManagerKey } from './locales.ts'
import { createSkillManagerApi } from './api-client.ts'
import { SkillManagerIcon } from './SkillManagerIcon.tsx'
import { createUpdateBadge } from './update-badge.ts'
import { SkillManagerPage } from './SkillManagerPage.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'skill-manager': SkillManagerKey
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'skill-manager'

/** Settings section id (also the nav key). */
export const SECTION_ID = 'skill-manager'

/** Required browser services. */
export const inject = ['slots', 'locale']

/**
 * Register the dictionaries and the Settings section.
 * @param ctx - browser plugin context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'skill-manager: dictionaries')
  const t = ctx.locale.bind(NS)
  const api = createSkillManagerApi()
  // One shared update count for the nav icon and the page.
  const badge = createUpdateBadge(api)
  const Icon = (props: { readonly size: number }) => <SkillManagerIcon size={props.size} badge={badge} />
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: SECTION_ID,
    order: 60,
    label: () => t('nav'),
    locale: NS,
    inject: () => ({ api, badge }),
  }, SkillManagerPage))
  // The icon entry's id must equal the section id.
  ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
    name: 'settings.section.icon',
    id: SECTION_ID,
  }, Icon))
}
