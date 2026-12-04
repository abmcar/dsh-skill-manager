/** Copy for the Skill Manager Settings page, in every language the plugin ships. */

/** Every dictionary key of the `skill-manager` namespace. */
export type SkillManagerKey =
  | 'nav'
  | 'title'
  | 'intro'
  | 'tabsLabel'
  | 'skillDirLabel'
  | 'loading'
  | 'loadFailed'
  | 'mirrorInvalid'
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
  | 'descriptionMissing'
  | 'descriptionRateLimited'
  | 'descriptionNetwork'
  | 'descriptionBadResponse'
  | 'notInstallable'
  | 'install'
  | 'installing'
  | 'installed'
  | 'reinstall'
  | 'confirmReinstallTitle'
  | 'confirmConflictTitle'
  | 'installTitle'
  | 'installingTitle'
  | 'retryInstallTitle'
  | 'reinstallTitle'
  | 'resultMeta'
  | 'confirmReinstall'
  | 'confirmConflictUnmanaged'
  | 'confirmConflictManaged'
  | 'confirmOverwrite'
  | 'cancel'
  | 'installFailed'
  | 'sourceGone'
  | 'invalidSnapshot'
  | 'reservedFolder'
  | 'tabSearch'
  | 'updateAll'
  | 'updatingAll'
  | 'updateAllTitle'
  | 'confirmUpdateAllMessage'
  | 'updateAllEditsWarning'
  | 'updateAllSummaryTitle'
  | 'updateAllSummary'
  | 'updateAllUpdated'
  | 'updateAllEdited'
  | 'close'
  | 'tabInstalledCount'
  | 'update'
  | 'updateTitle'
  | 'confirmUpdate'
  | 'confirmUpdateMessage'
  | 'remoteUpToDate'
  | 'remoteUnchecked'
  | 'remoteUpdateAvailable'
  | 'remoteSourceGone'
  | 'checkUpdates'
  | 'checking'
  | 'lastChecked'
  | 'checkFailed'
  | 'checkPartlyFailed'
  | 'stateUnreadable'
  | 'unreadableWarning'
  | 'uninstallTitle'
  | 'tabInstalled'
  | 'installedTitle'
  | 'installedEmpty'
  | 'installedLoadFailed'
  | 'stateUnchanged'
  | 'stateModified'
  | 'stateMissing'
  | 'uninstall'
  | 'installedMeta'
  | 'installedEmptyTitle'
  | 'goDiscover'
  | 'updateLabel'
  | 'uninstallLabel'
  | 'removeRecordLabel'
  | 'retryLabel'
  | 'updateAllPlanLabel'
  | 'removeRecord'
  | 'working'
  | 'confirmUninstall'
  | 'confirmUninstallMessage'
  | 'modifiedWarning'
  | 'actionFailed'
  | 'reinstallBlocked'

export const en: Record<SkillManagerKey, string> = {
  nav: 'Skills',
  title: 'Skills',
  intro: 'Find, install, and update skills from skills.sh',
  tabsLabel: 'Skill views',
  skillDirLabel: 'Skill directory',
  loading: 'Reading the skill directory',
  loadFailed: 'Could not load the skill directory: {message}',
  mirrorInvalid: 'The skills.sh mirror address in your DSH profile is not usable, so skills.sh is used directly: {message}',
  retry: 'Retry',
  searchTitle: 'Search skills on skills.sh',
  searchLabel: 'Search skills',
  searchPlaceholder: 'Search skills',
  searchHint: 'Type a keyword to find skills on skills.sh.',
  queryTooShort: 'Type at least 2 characters.',
  queryTooLong: 'Keywords can be at most {max} characters.',
  searching: 'Searching',
  noResults: 'No skills match "{query}".',
  resultsLabel: 'Search results',
  searchFailed: 'Search failed: {message}',
  errorNetwork: 'Could not reach skills.sh. Check your network or mirror setting.',
  errorRateLimited: 'skills.sh is limiting requests. Retry in a moment.',
  errorBadResponse: 'skills.sh sent an unexpected response.',
  installs: '{count} installs',
  descriptionLoading: 'Reading the description',
  descriptionUnavailable: 'No description.',
  descriptionFailed: 'Could not read the description: {message}',
  descriptionMissing: 'skills.sh has no page for this skill.',
  descriptionRateLimited: 'skills.sh is limiting requests.',
  descriptionNetwork: 'Could not reach skills.sh.',
  descriptionBadResponse: 'skills.sh sent an unexpected page.',
  notInstallable: 'Only skills from GitHub can be installed.',
  install: 'Install',
  installing: 'Installing…',
  installed: 'Installed',
  reinstall: 'Reinstall',
  confirmReinstallTitle: 'Reinstall "{name}"?',
  confirmConflictTitle: 'Replace the "{folder}" folder?',
  installTitle: 'Install {name}',
  installingTitle: 'Installing {name}',
  retryInstallTitle: 'Retry installing {name}',
  reinstallTitle: 'Reinstall {name}',
  resultMeta: '{source} · {installs}',
  confirmReinstall: 'The {folder} folder will be replaced with the latest version from skills.sh, and any local edits in it will be lost.',
  confirmConflictUnmanaged: 'This folder holds a skill that was not installed from here. Its files will be lost once {name} replaces it.',
  confirmConflictManaged: 'This folder belongs to the installed skill {owner}. Once {name} replaces it, {owner} will no longer be managed here.',
  confirmOverwrite: 'Replace',
  cancel: 'Cancel',
  installFailed: 'Install failed: {message}',
  sourceGone: 'skills.sh no longer serves this skill.',
  invalidSnapshot: 'The files from skills.sh cannot be installed safely: {message}',
  tabSearch: 'Discover',
  updateAll: 'Update all ({count})',
  updatingAll: 'Updating…',
  updateAllTitle: 'Update {count} skills?',
  confirmUpdateAllMessage: 'Their folders will be replaced with the latest versions from skills.sh.',
  updateAllEditsWarning: 'Skills marked as locally modified or unreadable will lose any local edits.',
  updateAllSummaryTitle: 'Update all results',
  updateAllSummary: '{updated} updated, {failed} not updated',
  updateAllUpdated: 'Updated',
  updateAllEdited: 'Edited after you confirmed, so not updated. Update it from its row.',
  close: 'Close',
  tabInstalledCount: 'Installed, updates available: {count}',
  update: 'Update',
  updateTitle: 'Update "{name}"?',
  confirmUpdate: 'Update',
  confirmUpdateMessage: 'The {name} folder will be replaced with the latest version from skills.sh.',
  remoteUpToDate: 'Up to date',
  remoteUnchecked: 'Not checked yet',
  remoteUpdateAvailable: 'Update available',
  remoteSourceGone: 'No longer on skills.sh',
  checkUpdates: 'Check for updates',
  checking: 'Checking for updates',
  lastChecked: 'Last checked {time}',
  checkFailed: 'Could not check for updates: {message}',
  checkPartlyFailed: '{count} skills could not be checked and keep their last result.',
  stateUnreadable: 'Unreadable',
  unreadableWarning: 'Its files could not be read, so local edits may be lost.',
  uninstallTitle: 'Uninstall "{name}"?',
  tabInstalled: 'Installed',
  installedTitle: 'Installed skills',
  installedEmpty: 'Skills you install from Discover show up here.',
  installedLoadFailed: 'Could not load installed skills: {message}',
  stateUnchanged: 'Not modified',
  stateModified: 'Locally modified',
  stateMissing: 'Missing locally',
  uninstall: 'Uninstall',
  installedMeta: '{source} · Installed {time}',
  installedEmptyTitle: 'No skills installed yet',
  goDiscover: 'Go to Discover',
  updateLabel: 'Update {name}',
  uninstallLabel: 'Uninstall {name}',
  removeRecordLabel: 'Remove record: {name}',
  retryLabel: 'Retry {name}',
  updateAllPlanLabel: 'Skills to update',
  removeRecord: 'Remove record',
  working: 'Working…',
  confirmUninstall: 'Uninstall',
  confirmUninstallMessage: 'The {name} folder will be deleted from the skill directory.',
  modifiedWarning: 'Its files were edited locally, and those edits will be lost.',
  actionFailed: 'Failed: {message}',
  reinstallBlocked: 'Another skill now uses this folder. Install it from Discover to see the details.',
  reservedFolder: 'This folder name is reserved in the skill directory, so the skill cannot be installed.',
}

export const zh: Record<SkillManagerKey, string> = {
  nav: '技能',
  title: '技能',
  intro: '从 skills.sh 查找、安装和更新技能',
  tabsLabel: '技能视图',
  skillDirLabel: '技能目录',
  loading: '正在读取技能目录',
  loadFailed: '无法获取技能目录：{message}',
  mirrorInvalid: 'DSH 配置中的 skills.sh 镜像地址不可用，已改为直连 skills.sh：{message}',
  retry: '重试',
  searchTitle: '搜索 skills.sh 上的技能',
  searchLabel: '搜索技能',
  searchPlaceholder: '搜索技能',
  searchHint: '输入关键词，从 skills.sh 查找技能',
  queryTooShort: '至少输入 2 个字符',
  queryTooLong: '关键词最多 {max} 个字符',
  searching: '正在搜索',
  noResults: '没有与「{query}」匹配的技能',
  resultsLabel: '搜索结果',
  searchFailed: '搜索失败：{message}',
  errorNetwork: '无法连接 skills.sh，请检查网络或镜像设置',
  errorRateLimited: 'skills.sh 暂时限制了请求，请稍后重试',
  errorBadResponse: 'skills.sh 返回了无法识别的内容',
  installs: '{count} 次安装',
  descriptionLoading: '正在读取简介',
  descriptionUnavailable: '暂无简介',
  descriptionFailed: '无法读取简介：{message}',
  descriptionMissing: 'skills.sh 上没有这个技能的页面',
  descriptionRateLimited: 'skills.sh 暂时限制了请求',
  descriptionNetwork: '无法连接 skills.sh',
  descriptionBadResponse: 'skills.sh 返回了无法识别的页面',
  notInstallable: '只能安装来自 GitHub 的技能',
  install: '安装',
  installing: '安装中…',
  installed: '已安装',
  reinstall: '重新安装',
  confirmReinstallTitle: '重新安装「{name}」？',
  confirmConflictTitle: '替换文件夹「{folder}」？',
  installTitle: '安装 {name}',
  installingTitle: '正在安装 {name}',
  retryInstallTitle: '重试安装 {name}',
  reinstallTitle: '重新安装 {name}',
  resultMeta: '{source} · {installs}',
  confirmReinstall: '文件夹 {folder} 会换成 skills.sh 上的最新版本，其中的本地修改会丢失',
  confirmConflictUnmanaged: '这个文件夹里的技能不是从这里安装的，换成 {name} 后它的文件会丢失',
  confirmConflictManaged: '这个文件夹属于已安装的技能 {owner}，换成 {name} 后 {owner} 不再由这里管理',
  confirmOverwrite: '替换',
  cancel: '取消',
  installFailed: '安装失败：{message}',
  sourceGone: 'skills.sh 已不再提供这个技能',
  invalidSnapshot: 'skills.sh 返回的文件无法安全安装：{message}',
  tabSearch: '发现',
  updateAll: '全部更新（{count}）',
  updatingAll: '更新中…',
  updateAllTitle: '更新 {count} 个技能？',
  confirmUpdateAllMessage: '它们的文件夹会换成 skills.sh 上的最新版本',
  updateAllEditsWarning: '标为本地已修改或无法读取的技能会丢失本地修改',
  updateAllSummaryTitle: '全部更新结果',
  updateAllSummary: '已更新 {updated} 个，{failed} 个未更新',
  updateAllUpdated: '已更新',
  updateAllEdited: '确认后又被修改，未更新，请在它所在的行单独更新',
  close: '关闭',
  tabInstalledCount: '已安装，{count} 个可更新',
  update: '更新',
  updateTitle: '更新「{name}」？',
  confirmUpdate: '更新',
  confirmUpdateMessage: '文件夹 {name} 会换成 skills.sh 上的最新版本',
  remoteUpToDate: '已是最新',
  remoteUnchecked: '尚未检查',
  remoteUpdateAvailable: '有更新',
  remoteSourceGone: '来源已失效',
  checkUpdates: '检查更新',
  checking: '正在检查更新',
  lastChecked: '上次检查于 {time}',
  checkFailed: '无法检查更新：{message}',
  checkPartlyFailed: '{count} 个技能未能检查，暂时保留上次的结果',
  stateUnreadable: '无法读取',
  unreadableWarning: '它的文件无法读取，可能有本地修改会丢失',
  uninstallTitle: '卸载「{name}」？',
  tabInstalled: '已安装',
  installedTitle: '已安装的技能',
  installedEmpty: '从「发现」安装的技能会显示在这里',
  installedLoadFailed: '无法读取已安装的技能：{message}',
  stateUnchanged: '未修改',
  stateModified: '本地已修改',
  stateMissing: '本地缺失',
  uninstall: '卸载',
  installedMeta: '{source} · 安装于 {time}',
  installedEmptyTitle: '还没有安装技能',
  goDiscover: '去发现',
  updateLabel: '更新 {name}',
  uninstallLabel: '卸载 {name}',
  removeRecordLabel: '删除记录：{name}',
  retryLabel: '重试 {name}',
  updateAllPlanLabel: '要更新的技能',
  removeRecord: '删除记录',
  working: '处理中…',
  confirmUninstall: '卸载',
  confirmUninstallMessage: '文件夹 {name} 会从技能目录中删除',
  modifiedWarning: '它的文件在本地改过，这些修改会丢失',
  actionFailed: '操作失败：{message}',
  reinstallBlocked: '这个文件夹已被另一个技能占用，请到「发现」里安装以查看详情',
  reservedFolder: '这个文件夹名在技能目录中被保留，无法安装',
}
