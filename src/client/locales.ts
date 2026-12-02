/** Copy for the Skill Manager Settings page, in every language the plugin ships. */

/** Every dictionary key of the `skill-manager` namespace. */
export type SkillManagerKey =
  | 'nav'
  | 'title'
  | 'skillDirLabel'
  | 'loading'
  | 'loadFailed'
  | 'retry'
  | 'unsupportedHomes'

export const en: Record<SkillManagerKey, string> = {
  nav: 'Skill Manager',
  title: 'Skill Manager',
  skillDirLabel: 'DSH skill directory',
  loading: 'Loading…',
  loadFailed: 'Could not reach the Skill Manager: {message}',
  retry: 'Retry',
  unsupportedHomes: 'DSH scans skills from more than one DSH home, so the Skill Manager cannot tell where to install. Configure every skill provider with the same dshHome. Directories found:',
}

export const zh: Record<SkillManagerKey, string> = {
  nav: '技能管理',
  title: '技能管理',
  skillDirLabel: 'DSH 技能目录',
  loading: '加载中…',
  loadFailed: '无法连接技能管理：{message}',
  retry: '重试',
  unsupportedHomes: 'DSH 从多个 DSH 主目录扫描技能，技能管理无法确定安装位置。请为所有技能提供者配置相同的 dshHome。检测到的目录：',
}
