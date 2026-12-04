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
  | 'installedAt'
  | 'stateUnchanged'
  | 'stateModified'
  | 'stateMissing'
  | 'uninstall'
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
  loadFailed: 'Could not read the skill directory: {message}',
  mirrorInvalid: 'The skills.sh mirror address in your DSH profile is not usable, so skills.sh is used directly: {message}',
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
  descriptionFailed: 'Could not load the description: {message}',
  descriptionMissing: 'skills.sh has no page for this skill.',
  descriptionRateLimited: 'skills.sh is limiting requests. Retry in a moment.',
  descriptionNetwork: 'Could not reach skills.sh for the description.',
  descriptionBadResponse: 'skills.sh sent an unexpected page for this skill.',
  notInstallable: 'Not installable via skills.sh (not a GitHub source).',
  install: 'Install',
  installing: 'Installing…',
  installed: 'Installed',
  reinstall: 'Reinstall',
  confirmTitle: 'Confirm overwrite',
  confirmReinstall: 'Reinstall {name}? The folder "{folder}" will be replaced with the current Snapshot from skills.sh, and any local edits in it will be lost.',
  confirmConflictUnmanaged: 'The folder "{folder}" already holds a skill that Skill Manager did not install. Replace it with {name}? Its current files will be lost.',
  confirmConflictManaged: 'The folder "{folder}" belongs to the Managed skill {owner}. Replace it with {name}? {owner} will no longer be managed.',
  confirmOverwrite: 'Replace',
  cancel: 'Cancel',
  installFailed: 'Install failed: {message}',
  sourceGone: 'skills.sh no longer serves this skill (Source gone).',
  invalidSnapshot: 'skills.sh sent files that cannot be installed safely: {message}',
  tabSearch: 'Discover',
  updateAll: 'Update all ({count})',
  updatingAll: 'Updating…',
  updateAllTitle: 'Confirm update all',
  confirmUpdateAllMessage: 'Update these {count} skills to their current Snapshots from skills.sh? Each folder will be replaced.',
  updateAllEditsWarning: 'Skills marked as edited will lose their local edits.',
  updateAllSummaryTitle: 'Update all results',
  updateAllSummary: '{updated} updated, {failed} not updated.',
  updateAllUpdated: 'updated',
  updateAllEdited: 'edited since the confirmation, not updated; update it from its row.',
  close: 'Close',
  tabInstalledCount: 'Installed, updates available: {count}',
  update: 'Update',
  updateTitle: 'Confirm update',
  confirmUpdate: 'Yes, update',
  confirmUpdateMessage: 'Update {name} to the current Snapshot from skills.sh? Its folder will be replaced.',
  remoteUpToDate: 'Up to date',
  remoteUpdateAvailable: 'Update available',
  remoteSourceGone: 'Source gone',
  checkUpdates: 'Check for updates',
  checking: 'Checking…',
  lastChecked: 'Last checked {time}',
  checkFailed: 'Could not check for updates: {message}',
  checkPartlyFailed: '{count} skills could not be checked and keep their last known state:',
  stateUnreadable: 'Cannot read',
  unreadableWarning: 'Its files could not be read, so local edits cannot be ruled out.',
  uninstallTitle: 'Confirm uninstall',
  tabInstalled: 'Installed',
  installedTitle: 'Managed skills',
  installedEmpty: 'No skills installed by Skill Manager yet. Find one in the search tab.',
  installedLoadFailed: 'Could not load the Managed skills: {message}',
  installedAt: 'Installed {time}',
  stateUnchanged: 'Not modified',
  stateModified: 'Locally modified',
  stateMissing: 'Missing locally',
  uninstall: 'Uninstall',
  removeRecord: 'Remove record',
  working: 'Working…',
  confirmUninstall: 'Yes, uninstall',
  confirmUninstallMessage: 'Uninstall {name}? Its folder will be deleted from the DSH skill directory.',
  modifiedWarning: 'Its files were edited locally, and those edits will be lost.',
  actionFailed: 'Failed: {message}',
  reinstallBlocked: 'The folder is now taken by another skill. Install it from the search tab to see the Conflict.',
  reservedFolder: 'The folder name is reserved in the DSH skill directory, so this skill cannot be installed.',
}

export const zh: Record<SkillManagerKey, string> = {
  nav: '技能',
  title: '技能',
  intro: '从 skills.sh 查找、安装和更新技能',
  tabsLabel: '技能视图',
  skillDirLabel: '技能目录',
  loading: '正在读取技能目录',
  loadFailed: '无法读取技能目录：{message}',
  mirrorInvalid: 'DSH 配置中的 skills.sh 镜像地址不可用，已改为直连 skills.sh：{message}',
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
  descriptionFailed: '简介加载失败：{message}',
  descriptionMissing: 'skills.sh 上没有这个技能的页面。',
  descriptionRateLimited: 'skills.sh 正在限流，请稍后重试。',
  descriptionNetwork: '无法连接 skills.sh 加载简介。',
  descriptionBadResponse: 'skills.sh 返回了无法识别的技能页面。',
  notInstallable: '无法通过 skills.sh 安装（不是 GitHub 来源）。',
  install: '安装',
  installing: '安装中…',
  installed: '已安装',
  reinstall: '重新安装',
  confirmTitle: '确认覆盖',
  confirmReinstall: '重新安装 {name}？文件夹“{folder}”会被替换为 skills.sh 上的当前快照，其中的本地修改将会丢失。',
  confirmConflictUnmanaged: '文件夹“{folder}”里已有一个不是由技能管理安装的技能。要用 {name} 替换它吗？它现有的文件将会丢失。',
  confirmConflictManaged: '文件夹“{folder}”属于已管理的技能 {owner}。要用 {name} 替换它吗？{owner} 将不再被管理。',
  confirmOverwrite: '替换',
  cancel: '取消',
  installFailed: '安装失败：{message}',
  sourceGone: 'skills.sh 已不再提供这个技能（来源已失效）。',
  invalidSnapshot: 'skills.sh 返回的文件无法安全安装：{message}',
  tabSearch: '发现',
  updateAll: '全部更新（{count}）',
  updatingAll: '更新中…',
  updateAllTitle: '确认全部更新',
  confirmUpdateAllMessage: '把这 {count} 个技能更新到 skills.sh 上的当前快照？每个文件夹都会被替换。',
  updateAllEditsWarning: '标为已修改的技能会丢失本地修改。',
  updateAllSummaryTitle: '全部更新结果',
  updateAllSummary: '已更新 {updated} 个，未更新 {failed} 个。',
  updateAllUpdated: '已更新',
  updateAllEdited: '确认后又被修改，未更新；请在它所在的行单独更新。',
  close: '关闭',
  tabInstalledCount: '已安装，{count} 个可更新',
  update: '更新',
  updateTitle: '确认更新',
  confirmUpdate: '确认更新',
  confirmUpdateMessage: '把 {name} 更新到 skills.sh 上的当前快照？它的文件夹会被替换。',
  remoteUpToDate: '最新',
  remoteUpdateAvailable: '有更新',
  remoteSourceGone: '来源已失效',
  checkUpdates: '检查更新',
  checking: '检查中…',
  lastChecked: '上次检查 {time}',
  checkFailed: '检查更新失败：{message}',
  checkPartlyFailed: '{count} 个技能未能检查，保留上次的状态：',
  stateUnreadable: '无法读取',
  unreadableWarning: '它的文件无法读取，不能排除本地修改。',
  uninstallTitle: '确认卸载',
  tabInstalled: '已安装',
  installedTitle: '已管理的技能',
  installedEmpty: '技能管理还没有安装任何技能。可以在查找页里安装。',
  installedLoadFailed: '无法加载已管理的技能：{message}',
  installedAt: '安装于 {time}',
  stateUnchanged: '未修改',
  stateModified: '本地已修改',
  stateMissing: '本地缺失',
  uninstall: '卸载',
  removeRecord: '删除记录',
  working: '处理中…',
  confirmUninstall: '确认卸载',
  confirmUninstallMessage: '卸载 {name}？它的文件夹会从 DSH 技能目录中删除。',
  modifiedWarning: '它的文件在本地被编辑过，这些修改将会丢失。',
  actionFailed: '操作失败：{message}',
  reinstallBlocked: '这个文件夹现在被另一个技能占用。请在查找页安装它，以查看冲突说明。',
  reservedFolder: '该文件夹名在 DSH 技能目录中是保留名称，无法安装这个技能。',
}
