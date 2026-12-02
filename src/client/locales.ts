/** Copy for the Skill Manager Settings page, in every language the plugin ships. */

/** Every dictionary key of the `skill-manager` namespace. */
export type SkillManagerKey =
  | 'nav'
  | 'title'
  | 'skillDirLabel'
  | 'loading'
  | 'loadFailed'
  | 'retry'
  | 'searchTitle'
  | 'searchLabel'
  | 'searchPlaceholder'
  | 'searchHint'
  | 'queryTooShort'
  | 'queryTooLong'
  | 'searching'
  | 'noResults'
  | 'resultsLabel'
  | 'searchFailed'
  | 'errorNetwork'
  | 'errorRateLimited'
  | 'errorBadResponse'
  | 'installs'
  | 'descriptionLoading'
  | 'descriptionUnavailable'
  | 'descriptionFailed'
  | 'loadDescription'
  | 'notInstallable'
  | 'install'
  | 'installing'
  | 'installed'
  | 'reinstall'
  | 'confirmTitle'
  | 'confirmReinstall'
  | 'confirmConflictUnmanaged'
  | 'confirmConflictManaged'
  | 'confirmOverwrite'
  | 'cancel'
  | 'installFailed'
  | 'sourceGone'
  | 'invalidSnapshot'
  | 'reservedFolder'

export const en: Record<SkillManagerKey, string> = {
  nav: 'Skill Manager',
  title: 'Skill Manager',
  skillDirLabel: 'DSH skill directory',
  loading: 'Loading…',
  loadFailed: 'Could not reach the Skill Manager: {message}',
  retry: 'Retry',
  searchTitle: 'Find skills on skills.sh',
  searchLabel: 'Search skills.sh',
  searchPlaceholder: 'Search by keyword, e.g. react',
  searchHint: 'Type a keyword to search skills.sh.',
  queryTooShort: 'Type at least 2 characters to search.',
  queryTooLong: 'Keywords can be at most {max} characters.',
  searching: 'Searching skills.sh…',
  noResults: 'No skills match "{query}". Try another keyword.',
  resultsLabel: 'Search results',
  searchFailed: 'Search failed: {message}',
  errorNetwork: 'Could not reach skills.sh. Check your network or mirror setting, then retry.',
  errorRateLimited: 'skills.sh is limiting requests right now. Wait a moment, then retry.',
  errorBadResponse: 'skills.sh sent an unexpected answer. Retry later.',
  installs: '{count} installs',
  descriptionLoading: 'Loading description…',
  descriptionUnavailable: 'No description available.',
  descriptionFailed: 'Could not load the description.',
  loadDescription: 'Show description',
  notInstallable: 'Not installable via skills.sh (not a GitHub source).',
  install: "Install",
  installing: "Installing…",
  installed: "Installed",
  reinstall: "Reinstall",
  confirmTitle: "Confirm overwrite",
  confirmReinstall: "Reinstall {name}? The folder \"{folder}\" will be replaced with the latest version from skills.sh, and any local edits in it will be lost.",
  confirmConflictUnmanaged: "The folder \"{folder}\" already holds a skill that Skill Manager did not install. Replace it with {name}? Its current files will be lost.",
  confirmConflictManaged: "The folder \"{folder}\" belongs to the Managed skill {owner}. Replace it with {name}? {owner} will no longer be managed.",
  confirmOverwrite: "Replace",
  cancel: "Cancel",
  installFailed: "Install failed: {message}",
  sourceGone: "skills.sh no longer serves this skill (Source gone).",
  invalidSnapshot: "skills.sh sent files that cannot be installed safely: {message}",
  reservedFolder: "The folder name is reserved in the DSH skill directory, so this skill cannot be installed.",
}

export const zh: Record<SkillManagerKey, string> = {
  nav: '技能管理',
  title: '技能管理',
  skillDirLabel: 'DSH 技能目录',
  loading: '加载中…',
  loadFailed: '无法连接技能管理：{message}',
  retry: '重试',
  searchTitle: '在 skills.sh 查找技能',
  searchLabel: '搜索 skills.sh',
  searchPlaceholder: '输入关键词，例如 react',
  searchHint: '输入关键词搜索 skills.sh。',
  queryTooShort: '至少输入 2 个字符才能搜索。',
  queryTooLong: '关键词最多 {max} 个字符。',
  searching: '正在搜索 skills.sh…',
  noResults: '没有与“{query}”匹配的技能，换个关键词试试。',
  resultsLabel: '搜索结果',
  searchFailed: '搜索失败：{message}',
  errorNetwork: '无法连接 skills.sh。请检查网络或镜像设置后重试。',
  errorRateLimited: 'skills.sh 正在限流，请稍等后重试。',
  errorBadResponse: 'skills.sh 返回了无法识别的内容，请稍后重试。',
  installs: '{count} 次安装',
  descriptionLoading: '正在加载简介…',
  descriptionUnavailable: '暂无简介。',
  descriptionFailed: '简介加载失败。',
  loadDescription: '显示简介',
  notInstallable: '无法通过 skills.sh 安装（不是 GitHub 来源）。',
  install: "安装",
  installing: "安装中…",
  installed: "已安装",
  reinstall: "重新安装",
  confirmTitle: "确认覆盖",
  confirmReinstall: "重新安装 {name}？文件夹“{folder}”会被替换为 skills.sh 上的最新版本，其中的本地修改将会丢失。",
  confirmConflictUnmanaged: "文件夹“{folder}”里已有一个不是由技能管理安装的技能。要用 {name} 替换它吗？它现有的文件将会丢失。",
  confirmConflictManaged: "文件夹“{folder}”属于已管理的技能 {owner}。要用 {name} 替换它吗？{owner} 将不再被管理。",
  confirmOverwrite: "替换",
  cancel: "取消",
  installFailed: "安装失败：{message}",
  sourceGone: "skills.sh 已不再提供这个技能（来源已失效）。",
  invalidSnapshot: "skills.sh 返回的文件无法安全安装：{message}",
  reservedFolder: "该文件夹名在 DSH 技能目录中是保留名称，无法安装这个技能。",
}
