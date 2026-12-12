export type MarkdownThemeColorKey =
  | 'heading'
  | 'bold'
  | 'body'
  | 'highlight'
  | 'inlineCodeText'
  | 'inlineCodeBg'
  | 'inlineCodeBorder'
  | 'listMarker'
  | 'link'
  | 'blockquoteBorder'
  | 'tableBg'
  | 'tableHeaderBg'
  | 'tableBorder'

export type MarkdownThemeColors = Record<MarkdownThemeColorKey, string>

export interface MarkdownThemePreset {
  id: string
  label: string
  labelZh: string
  inlineCodeBorderEnabled?: boolean
  colors: MarkdownThemeColors
}

export interface MarkdownThemeConfig {
  enabled: boolean
  darkOnly: boolean
  inlineCodeBorderEnabled: boolean
  presetId: string
  colors: MarkdownThemeColors
}

export interface MarkdownThemeTokenMeta {
  key: MarkdownThemeColorKey
  group: 'emphasis' | 'codeAndAccents' | 'table'
  label: string
  labelZh: string
  description: string
  descriptionZh: string
}

export const ICE_BLUE_COLORS: MarkdownThemeColors = {
  heading: '#96B4D4',
  bold: '#DFE5EE',
  body: '#C5CCD6',
  highlight: '#D6E0EC',
  inlineCodeText: '#C9D2DD',
  inlineCodeBg: '#20232B',
  inlineCodeBorder: '#2A2F3A',
  listMarker: '#8299B2',
  link: '#5FA3EC',
  blockquoteBorder: '#616E7E',
  tableBg: '#161920',
  tableHeaderBg: '#1A1E27',
  tableBorder: '#282E3A',
}

export const MARKDOWN_THEME_PRESETS: Record<string, MarkdownThemePreset> = {
  'ice-blue': {
    id: 'ice-blue',
    label: 'Ice Blue (Soft Mist)',
    labelZh: '冰蓝柔白 (Soft Mist)',
    inlineCodeBorderEnabled: false,
    colors: { ...ICE_BLUE_COLORS },
  },
  'slate-mist': {
    id: 'slate-mist',
    label: 'Slate Mist (Quiet Steel)',
    labelZh: '静谧灰蓝 (Slate Mist)',
    inlineCodeBorderEnabled: false,
    colors: {
      heading: '#9DB1C7',
      bold: '#E3E8EF',
      body: '#C2CBD6',
      highlight: '#D5DEE8',
      inlineCodeText: '#C5CED9',
      inlineCodeBg: '#1D2027',
      inlineCodeBorder: '#282C36',
      listMarker: '#7E90A4',
      link: '#94AAC2',
      blockquoteBorder: '#5D6A79',
      tableBg: '#15181E',
      tableHeaderBg: '#191D25',
      tableBorder: '#262B35',
    },
  },
  'mint-slate': {
    id: 'mint-slate',
    label: 'Mint Slate (Soft Emerald)',
    labelZh: '薄荷青灰 (Mint Slate)',
    inlineCodeBorderEnabled: false,
    colors: {
      heading: '#7DC3AC',
      bold: '#E4ECE9',
      body: '#C5D5CF',
      highlight: '#CBE4DA',
      inlineCodeText: '#BDD3CA',
      inlineCodeBg: '#1A211F',
      inlineCodeBorder: '#242F2C',
      listMarker: '#6B9E8E',
      link: '#86B8A7',
      blockquoteBorder: '#5A756C',
      tableBg: '#141A18',
      tableHeaderBg: '#18201E',
      tableBorder: '#232E2B',
    },
  },
  'warm-amber': {
    id: 'warm-amber',
    label: 'Warm Parchment (Amber)',
    labelZh: '暖调羊皮纸 (Warm Amber)',
    inlineCodeBorderEnabled: false,
    colors: {
      heading: '#D4A872',
      bold: '#EDE6DB',
      body: '#D4CBC0',
      highlight: '#E6D6BC',
      inlineCodeText: '#D8C7AF',
      inlineCodeBg: '#221E19',
      inlineCodeBorder: '#2F2922',
      listMarker: '#AD8D62',
      link: '#C2A378',
      blockquoteBorder: '#7D6A52',
      tableBg: '#191714',
      tableHeaderBg: '#1F1B17',
      tableBorder: '#2D2721',
    },
  },
  'classic-sky': {
    id: 'classic-sky',
    label: 'Classic Sky (High Vivid)',
    labelZh: '经典高饱和天蓝 (原版)',
    inlineCodeBorderEnabled: true,
    colors: {
      heading: '#38BDF8',
      bold: '#F4F4F5',
      body: '#E4E4E7',
      highlight: '#BAE6FD',
      inlineCodeText: '#BAE6FD',
      inlineCodeBg: '#161D2B',
      inlineCodeBorder: '#1D4B6E',
      listMarker: '#38BDF8',
      link: '#60A5FA',
      blockquoteBorder: '#52525B',
      tableBg: '#151923',
      tableHeaderBg: '#19202E',
      tableBorder: '#263246',
    },
  },
}

export const DEFAULT_MARKDOWN_THEME_PRESET_ID = 'ice-blue'

export const DEFAULT_MARKDOWN_THEME: MarkdownThemeConfig = {
  enabled: true,
  darkOnly: true,
  inlineCodeBorderEnabled: false,
  presetId: DEFAULT_MARKDOWN_THEME_PRESET_ID,
  colors: { ...ICE_BLUE_COLORS },
}

export const MARKDOWN_THEME_TOKEN_KEYS: MarkdownThemeColorKey[] = [
  'heading',
  'bold',
  'body',
  'highlight',
  'inlineCodeText',
  'inlineCodeBg',
  'inlineCodeBorder',
  'listMarker',
  'link',
  'blockquoteBorder',
  'tableBg',
  'tableHeaderBg',
  'tableBorder',
]

export const MARKDOWN_THEME_TOKEN_META: MarkdownThemeTokenMeta[] = [
  {
    key: 'heading',
    group: 'emphasis',
    label: 'Heading color (H1-H6)',
    labelZh: '标题颜色 (H1-H6)',
    description: 'Text and divider accent color across heading levels H1 through H6.',
    descriptionZh: '控制 H1 到 H6 各级标题的文字及底部分隔线颜色。',
  },
  {
    key: 'bold',
    group: 'emphasis',
    label: 'Bold text color',
    labelZh: '加粗文本颜色',
    description: 'Color for **bold** emphasis spans inside messages, notes, and side panels.',
    descriptionZh: '控制消息与侧栏中 **加粗** 强调文本的颜色。',
  },
  {
    key: 'body',
    group: 'emphasis',
    label: 'Body text color',
    labelZh: '正文文本颜色',
    description: 'Primary foreground color for Markdown paragraphs and list text.',
    descriptionZh: '控制 Markdown 段落与列表正文的默认前景色。',
  },
  {
    key: 'highlight',
    group: 'emphasis',
    label: 'Highlight text color',
    labelZh: '高亮强调颜色',
    description: 'Text color for highlighted emphasis spans and focus markers.',
    descriptionZh: '控制重点高亮标记与强调片段的前景色。',
  },
  {
    key: 'inlineCodeText',
    group: 'codeAndAccents',
    label: 'Inline code text',
    labelZh: '行内代码文字',
    description: 'Foreground color inside `inline code` pills such as @all or symbol names.',
    descriptionZh: '控制 `行内代码`（如 @all、符号名）胶囊中的文字颜色。',
  },
  {
    key: 'inlineCodeBg',
    group: 'codeAndAccents',
    label: 'Inline code background',
    labelZh: '行内代码背景',
    description: 'Pill fill color behind `inline code` spans.',
    descriptionZh: '控制 `行内代码` 胶囊的底色填充。',
  },
  {
    key: 'inlineCodeBorder',
    group: 'codeAndAccents',
    label: 'Inline code border',
    labelZh: '行内代码边框',
    description: 'Stroke outline color around `inline code` pills.',
    descriptionZh: '控制 `行内代码` 胶囊的外边框描边颜色。',
  },
  {
    key: 'listMarker',
    group: 'codeAndAccents',
    label: 'List marker color',
    labelZh: '列表符号颜色',
    description: 'Color for bullet points (-) and numbered list (1. 2. 3.) markers.',
    descriptionZh: '控制无序圆点 (-) 和有序列表 (1. 2. 3.) 编号符号颜色。',
  },
  {
    key: 'link',
    group: 'codeAndAccents',
    label: 'Link text color',
    labelZh: '链接文本颜色',
    description: 'Foreground color for clickable Markdown links and file references.',
    descriptionZh: '控制可点击的 Markdown 网页链接与文件跳转链接颜色。',
  },
  {
    key: 'blockquoteBorder',
    group: 'codeAndAccents',
    label: 'Blockquote border color',
    labelZh: '引用块左边框颜色',
    description: 'Left accent bar color on rendered > blockquote callouts.',
    descriptionZh: '控制 > 引用块左侧竖条的强调颜色。',
  },
  {
    key: 'tableBg',
    group: 'table',
    label: 'Table background',
    labelZh: '表格底色',
    description: 'Card surface background for Markdown tables (subtle lift above chat background).',
    descriptionZh: '控制 Markdown 表格卡片的整体底色，建议比主聊天背景略亮一点即可。',
  },
  {
    key: 'tableHeaderBg',
    group: 'table',
    label: 'Table header background',
    labelZh: '表头底色',
    description: 'Background fill for the table header row (keeps the borderless modern look).',
    descriptionZh: '控制表格首行表头区域的底色，略深/亮半格区分表头即可。',
  },
  {
    key: 'tableBorder',
    group: 'table',
    label: 'Table border & row dividers',
    labelZh: '表格边框与横线',
    description: 'Outer card border and horizontal row divider color for Markdown tables.',
    descriptionZh: '控制表格外框与行间水平分隔线的柔和描边颜色。',
  },
]

const HEX_6_RE = /^#?[0-9a-fA-F]{6}$/
const HEX_3_RE = /^#?[0-9a-fA-F]{3}$/

export function isValidHexColor(input: string): boolean {
  const trimmed = String(input || '').trim()
  return HEX_6_RE.test(trimmed) || HEX_3_RE.test(trimmed)
}

export function normalizeHexColor(input: unknown, fallback: string): string {
  const safeFallback =
    typeof fallback === 'string' && HEX_6_RE.test(fallback.trim())
      ? `#${fallback.trim().replace(/^#/, '').toUpperCase()}`
      : '#66A6F0'

  if (typeof input !== 'string') return safeFallback
  const trimmed = input.trim().replace(/^#/, '')
  if (/^[0-9a-fA-F]{6}$/.test(trimmed)) {
    return `#${trimmed.toUpperCase()}`
  }
  if (/^[0-9a-fA-F]{3}$/.test(trimmed)) {
    const expanded = trimmed
      .split('')
      .map((ch) => ch + ch)
      .join('')
    return `#${expanded.toUpperCase()}`
  }
  return safeFallback
}

export function getMarkdownThemePreset(presetId?: string): MarkdownThemePreset {
  if (presetId && MARKDOWN_THEME_PRESETS[presetId]) {
    return MARKDOWN_THEME_PRESETS[presetId]
  }
  return MARKDOWN_THEME_PRESETS[DEFAULT_MARKDOWN_THEME_PRESET_ID]
}

export function normalizeMarkdownThemeConfig(
  raw?: Partial<MarkdownThemeConfig> | null
): MarkdownThemeConfig {
  const preset = getMarkdownThemePreset(
    typeof raw?.presetId === 'string' ? raw.presetId : DEFAULT_MARKDOWN_THEME_PRESET_ID
  )
  const rawColors = (raw?.colors || {}) as Partial<Record<MarkdownThemeColorKey, unknown>>
  const colors = {} as MarkdownThemeColors

  for (const key of MARKDOWN_THEME_TOKEN_KEYS) {
    colors[key] = normalizeHexColor(rawColors[key], preset.colors[key])
  }

  return {
    enabled: typeof raw?.enabled === 'boolean' ? raw.enabled : DEFAULT_MARKDOWN_THEME.enabled,
    darkOnly: typeof raw?.darkOnly === 'boolean' ? raw.darkOnly : DEFAULT_MARKDOWN_THEME.darkOnly,
    inlineCodeBorderEnabled:
      typeof raw?.inlineCodeBorderEnabled === 'boolean'
        ? raw.inlineCodeBorderEnabled
        : (preset.inlineCodeBorderEnabled ?? false),
    presetId: preset.id,
    colors,
  }
}

export function isMarkdownTokenModified(
  config: MarkdownThemeConfig,
  key: MarkdownThemeColorKey
): boolean {
  const preset = getMarkdownThemePreset(config.presetId)
  if (key === 'inlineCodeBorder') {
    const presetBorderEnabled = preset.inlineCodeBorderEnabled ?? false
    if (Boolean(config.inlineCodeBorderEnabled) !== presetBorderEnabled) {
      return true
    }
    if (!config.inlineCodeBorderEnabled) {
      return false
    }
  }
  return (
    normalizeHexColor(config.colors[key], preset.colors[key]) !==
    normalizeHexColor(preset.colors[key], preset.colors[key])
  )
}

export function countCustomMarkdownTokens(config: MarkdownThemeConfig): number {
  let count = 0
  for (const key of MARKDOWN_THEME_TOKEN_KEYS) {
    if (isMarkdownTokenModified(config, key)) count += 1
  }
  return count
}

const PLAIN_MARKDOWN_CSS_VARS: Record<string, string> = {
  '--md-heading': '#D4D4D8',
  '--md-bold': '#E4E4E7',
  '--md-body': '#C4C4CA',
  '--md-highlight': '#D4D4D8',
  '--md-code-text': '#C4C4CA',
  '--md-code-bg': 'transparent',
  '--md-code-border': 'transparent',
  '--md-marker': '#A1A1AA',
  '--md-link': '#C4C4CA',
  '--md-blockquote-border': '#3F3F46',
  '--md-table-bg': '#15171C',
  '--md-table-header-bg': '#191C22',
  '--md-table-border': '#252932',
}

export function isMarkdownStylingEffectivelyEnabled(
  config: MarkdownThemeConfig,
  themeMode: 'dark' | 'light' = 'dark'
): boolean {
  if (!config.enabled) return false
  if (config.darkOnly && themeMode === 'light') return false
  return true
}

export function getEffectiveMarkdownCssVars(
  config: MarkdownThemeConfig,
  options?: { themeMode?: 'dark' | 'light' }
): Record<string, string> {
  const normalized = normalizeMarkdownThemeConfig(config)
  if (!isMarkdownStylingEffectivelyEnabled(normalized, options?.themeMode ?? 'dark')) {
    return { ...PLAIN_MARKDOWN_CSS_VARS }
  }

  return {
    '--md-heading': normalized.colors.heading,
    '--md-bold': normalized.colors.bold,
    '--md-body': normalized.colors.body,
    '--md-highlight': normalized.colors.highlight,
    '--md-code-text': normalized.colors.inlineCodeText,
    '--md-code-bg': normalized.colors.inlineCodeBg,
    '--md-code-border': normalized.inlineCodeBorderEnabled
      ? normalized.colors.inlineCodeBorder
      : 'transparent',
    '--md-marker': normalized.colors.listMarker,
    '--md-link': normalized.colors.link,
    '--md-blockquote-border': normalized.colors.blockquoteBorder,
    '--md-table-bg': normalized.colors.tableBg,
    '--md-table-header-bg': normalized.colors.tableHeaderBg,
    '--md-table-border': normalized.colors.tableBorder,
  }
}

export function applyMarkdownThemeToDocument(
  rawConfig?: Partial<MarkdownThemeConfig> | null,
  doc: Document | undefined = typeof document !== 'undefined' ? document : undefined,
  options?: { themeMode?: 'dark' | 'light' }
): void {
  if (!doc?.documentElement) return
  const normalized = normalizeMarkdownThemeConfig(rawConfig)
  const effective = isMarkdownStylingEffectivelyEnabled(normalized, options?.themeMode ?? 'dark')
  const vars = getEffectiveMarkdownCssVars(normalized, options)

  for (const [prop, val] of Object.entries(vars)) {
    doc.documentElement.style.setProperty(prop, val)
  }
  doc.documentElement.dataset.mdStyling = effective ? 'on' : 'off'
}
