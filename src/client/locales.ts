/** Copy for the Skill Manager Settings page, in every language the plugin ships. */

/** Every dictionary key of the `skill-manager` namespace. */
export type SkillManagerKey =
  | 'nav'
  | 'title'
  | 'skillDirLabel'
  | 'loading'
  | 'loadFailed'
  | 'retry'

export const en: Record<SkillManagerKey, string> = {
  nav: 'Skill Manager',
  title: 'Skill Manager',
  skillDirLabel: 'DSH skill directory',
  loading: 'Loading…',
  loadFailed: 'Could not reach the Skill Manager: {message}',
  retry: 'Retry',
}

export const zh: Record<SkillManagerKey, string> = {
  nav: '技能管理',
  title: '技能管理',
  skillDirLabel: 'DSH 技能目录',
  loading: '加载中…',
  loadFailed: '无法连接技能管理：{message}',
  retry: '重试',
}
