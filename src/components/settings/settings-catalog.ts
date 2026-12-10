export type GeneralSettingCategory = 'trust' | 'dialogue' | 'navigation' | 'workspace'
export type GeneralSettingFilter = 'all' | GeneralSettingCategory

export interface GeneralCategoryMeta {
  readonly id: GeneralSettingFilter
  readonly labelZh: string
  readonly labelEn: string
  readonly badgeClass: string
}

export const GENERAL_SETTING_CATEGORIES: readonly GeneralCategoryMeta[] = [
  {
    id: 'all',
    labelZh: '全部 (All)',
    labelEn: 'All',
    badgeClass: 'bg-zinc-500/15 text-zinc-300 border-zinc-600/30',
  },
  {
    id: 'trust',
    labelZh: '权限与信任 (Trust)',
    labelEn: 'Trust & Automation',
    badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
  {
    id: 'dialogue',
    labelZh: '对话与阅读 (Dialogue)',
    labelEn: 'Dialogue & Reading',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
  {
    id: 'navigation',
    labelZh: '导航与辅助 (Navigation)',
    labelEn: 'Navigation',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  {
    id: 'workspace',
    labelZh: '工作区与语言 (Workspace)',
    labelEn: 'Workspace & Language',
    badgeClass: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
  },
]

export type GeneralSettingId =
  | 'permissionTrustMinutes'
  | 'autoGitCheckpoint'
  | 'autoSendGoOn'
  | 'showReasoning'
  | 'verboseAgentChat'
  | 'autoCollapsePrompt'
  | 'autoCollapseResponse'
  | 'collapseToolBatch'
  | 'floatingDiffView'
  | 'dialogueExpandActions'
  | 'toggleCenterDialogueAction'
  | 'mouseSideButtonNavigation'
  | 'showTimelineQuickJump'
  | 'showTimelineZoomWidget'
  | 'language'
  | 'collapseSidebarOnStartup'
  | 'antigravitySidePanelMode'
  | 'enableSwarmMode'

export interface GeneralSettingMeta {
  readonly id: GeneralSettingId
  readonly category: GeneralSettingCategory
  readonly searchText: string
}

export const GENERAL_SETTINGS_CATALOG: readonly GeneralSettingMeta[] = [
  {
    id: 'permissionTrustMinutes',
    category: 'trust',
    searchText:
      '临时信任持续时间 此对话信任 信任时间 信任时长 自动允许一次 权限 无限 滑块 temporary trust duration permissionTrustMinutes relay minutes infinite',
  },
  {
    id: 'autoGitCheckpoint',
    category: 'trust',
    searchText: '自动 Git 检查点 自动提交 回滚 checkpoint git autoGitCheckpoint',
  },
  {
    id: 'autoSendGoOn',
    category: 'trust',
    searchText: '自动发送 go on 续写 断连 重试 autoSendGoOn recovery',
  },
  {
    id: 'showReasoning',
    category: 'dialogue',
    searchText: '显示模型思考过程 推理 折叠卡片 reasoning thinking showReasoning',
  },
  {
    id: 'verboseAgentChat',
    category: 'dialogue',
    searchText: '详细代理思考过程 保留中间步骤 verboseAgentChat verbose agent chat',
  },
  {
    id: 'autoCollapsePrompt',
    category: 'dialogue',
    searchText: '自动收起过长的用户提示词 折叠 prompt autoCollapsePrompt',
  },
  {
    id: 'autoCollapseResponse',
    category: 'dialogue',
    searchText: '自动折叠超长 AI 回答 回复 response autoCollapseResponse',
  },
  {
    id: 'collapseToolBatch',
    category: 'dialogue',
    searchText: '折叠工具批处理卡片 工具调用 tool batch collapseToolBatch',
  },
  {
    id: 'floatingDiffView',
    category: 'dialogue',
    searchText: '右侧浮窗显示文件变更 Diff 差异对比 floatingDiffView',
  },
  {
    id: 'dialogueExpandActions',
    category: 'dialogue',
    searchText: '对话全屏伸缩快捷键 展开全部 折叠开关 Ctrl+Shift+O Ctrl+Shift+C expand collapse',
  },
  {
    id: 'toggleCenterDialogueAction',
    category: 'dialogue',
    searchText: '伸缩屏幕中央对话 Ctrl+Shift+D toggleCenterDialogue',
  },
  {
    id: 'mouseSideButtonNavigation',
    category: 'navigation',
    searchText: '鼠标侧键 Alt+点击 导航会话历史 后退 前进 mouseSideButtonNavigation history',
  },
  {
    id: 'showTimelineQuickJump',
    category: 'navigation',
    searchText: '时间线 右侧快捷跳转条 定位按钮 quick jump showTimelineQuickJump',
  },
  {
    id: 'showTimelineZoomWidget',
    category: 'navigation',
    searchText: '时间线 字体缩放控件 放大 缩小 zoom showTimelineZoomWidget',
  },
  {
    id: 'language',
    category: 'workspace',
    searchText: '界面语言 简体中文 English Deutsch language',
  },
  {
    id: 'collapseSidebarOnStartup',
    category: 'workspace',
    searchText: '启动时自动折叠左侧边栏 收起 侧栏 collapseSidebarOnStartup',
  },
  {
    id: 'antigravitySidePanelMode',
    category: 'workspace',
    searchText: 'Antigravity 右侧边栏 Side Question 模式 btw Ctrl+Shift+B antigravitySidePanelMode',
  },
  {
    id: 'enableSwarmMode',
    category: 'workspace',
    searchText: 'Antigravity Swarm 多代理蜂群模式 留言板 Ctrl+Shift+G enableSwarmMode',
  },
]

export const TRUST_PRESET_MINUTES: readonly number[] = [15, 30, 60, 180, 0]

export function filterGeneralSettings(
  category: GeneralSettingFilter,
  query: string,
  catalog: readonly GeneralSettingMeta[] = GENERAL_SETTINGS_CATALOG
): GeneralSettingId[] {
  const normalizedQuery = query.trim().toLowerCase()
  const tokens = normalizedQuery ? normalizedQuery.split(/\s+/).filter(Boolean) : []

  return catalog
    .filter((item) => {
      if (category !== 'all' && item.category !== category) return false
      if (tokens.length === 0) return true
      const haystack = `${item.id} ${item.category} ${item.searchText}`.toLowerCase()
      return tokens.every((tok) => haystack.includes(tok))
    })
    .map((item) => item.id)
}

export function getGeneralCategoryMeta(category: GeneralSettingCategory): GeneralCategoryMeta {
  return (
    GENERAL_SETTING_CATEGORIES.find((c) => c.id === category) ||
    GENERAL_SETTING_CATEGORIES[0]
  )
}
