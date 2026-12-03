import type { ToolPart } from '../types/opencode'

export interface ParsedSubagentResult {
  taskId?: string
  taskState?: string
  cleanResult: string
  rawOutput: string
  hasStructuredResult: boolean
  lineCount: number
  charCount: number
}

export interface ParsedWebSearchData {
  isFetch: boolean
  target: string
  domain?: string
  cleanOutput: string
  rawOutput: string
  lineCount: number
  charCount: number
  byteSizeStr: string
}

export const QUESTION_TOOLS = new Set(['question', 'ask', 'ask_user', 'askuser'])

export const WEB_SEARCH_TOOLS = new Set([
  'websearch',
  'web_search',
  'search_web',
  'google_search',
  'brave_search',
  'bing_search',
  'ddg_search',
  'duckduckgo_search',
])

export const WEB_FETCH_TOOLS = new Set([
  'webfetch',
  'web_fetch',
  'fetch_web',
  'read_url_content',
  'read_url',
  'url_fetch',
  'fetch',
  'browser',
  'browse',
  'browser_action',
  'web_scrape',
  'scrape',
])

/**
 * Checks whether a tool part (or tool name) represents an interactive user question tool.
 */
export function isQuestionTool(partOrName?: ToolPart | string | null): boolean {
  if (!partOrName) return false
  const rawName = typeof partOrName === 'string' ? partOrName : partOrName.tool
  return QUESTION_TOOLS.has((rawName || '').trim().toLowerCase())
}

/**
 * Checks whether a tool part is a subagent execution (e.g. OpenCode `task` / `subagent` tool).
 */
export function isSubagentTool(part?: ToolPart | null): boolean {
  if (!part) return false
  const toolName = (part.tool || '').toLowerCase()
  if (toolName === 'task' || toolName === 'subagent') return true
  if (part.state?.input && typeof part.state.input === 'object') {
    if (part.state.input.subagent_type || part.state.input.subagent) return true
  }
  return false
}

/**
 * Safely extracts a normalized string representation from any model format
 * without leaking `[object Object]`, `"undefined"`, or `"null"`.
 */
export function extractModelString(raw: unknown): string {
  if (!raw) return ''
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (trimmed === '[object Object]' || trimmed === 'undefined' || trimmed === 'null') return ''
    return trimmed
  }
  if (typeof raw === 'object' && raw !== null) {
    const obj = raw as Record<string, any>
    if (obj.providerID && obj.modelID) {
      return `${obj.providerID}/${obj.modelID}`
    }
    if (obj.modelID && typeof obj.modelID === 'string') {
      return obj.modelID
    }
    if (obj.id && typeof obj.id === 'string') {
      return obj.id
    }
    if (obj.name && typeof obj.name === 'string') {
      return obj.name
    }
    if (obj.targetModelId && typeof obj.targetModelId === 'string') {
      return obj.targetModelId
    }
    if (obj.targetId && typeof obj.targetId === 'string') {
      return obj.targetId
    }
    if (obj.model) {
      const nested = extractModelString(obj.model)
      if (nested) return nested
    }
  }
  return ''
}

/**
 * Parses subagent raw output to extract clean task result, taskId, and metadata.
 */
export function parseSubagentResult(rawOutput?: string): ParsedSubagentResult {
  const output = rawOutput || ''
  if (!output.trim()) {
    return {
      cleanResult: '',
      rawOutput: '',
      hasStructuredResult: false,
      lineCount: 0,
      charCount: 0,
    }
  }

  const taskIdMatch = output.match(/<task[^>]*\bid=["']([^"']+)["']/i)
  const taskId = taskIdMatch ? taskIdMatch[1] : undefined

  const taskStateMatch = output.match(/<task[^>]*\bstate=["']([^"']+)["']/i)
  const taskState = taskStateMatch ? taskStateMatch[1] : undefined

  const resultMatch = output.match(/<task_result>([\s\S]*?)<\/task_result>/i)
  let cleanResult = ''
  let hasStructuredResult = false

  if (resultMatch && resultMatch[1].trim()) {
    cleanResult = resultMatch[1].trim()
    hasStructuredResult = true
  } else {
    const cleaned = output
      .replace(/^GROK_TOOL_RESULT[^\n]*\n?/gm, '')
      .replace(/^No disk change\.[^\n]*\n?/gm, '')
      .replace(/^NOTE:[^\n]*\n?/gm, '')
      .replace(/<\/?task[^>]*>/gi, '')
      .replace(/<\/?task_result>/gi, '')
      .trim()
    cleanResult = cleaned || output
  }

  const lines = cleanResult.split('\n')
  return {
    taskId,
    taskState,
    cleanResult,
    rawOutput: output,
    hasStructuredResult,
    lineCount: cleanResult ? lines.length : 0,
    charCount: cleanResult.length,
  }
}

/**
 * Checks whether a given tool part is a web search or page fetch tool.
 */
export function isWebSearchTool(part?: ToolPart | null): boolean {
  if (!part) return false
  const toolName = (part.tool || '').toLowerCase()
  if (WEB_SEARCH_TOOLS.has(toolName) || WEB_FETCH_TOOLS.has(toolName)) {
    return true
  }

  const input = (part.state?.input || {}) as Record<string, any>
  const urlCandidate = input.url || input.Url || input.uri || input.link
  if (typeof urlCandidate === 'string') {
    const trimmed = urlCandidate.trim().toLowerCase()
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      return true
    }
  }

  if (toolName.includes('web') || toolName.includes('fetch') || toolName.includes('browser')) {
    return true
  }

  return false
}

/**
 * Normalizes and extracts clean target URL or query, domain, and formatted body.
 */
export function parseWebSearchData(part: ToolPart): ParsedWebSearchData {
  const toolName = (part.tool || '').toLowerCase()
  const input = (part.state?.input || {}) as Record<string, any>
  const rawOutput = String(part.state?.output || part.state?.error || '').trim()

  const isFetch =
    WEB_FETCH_TOOLS.has(toolName) ||
    Boolean(input.url || input.Url || input.uri || input.link) ||
    toolName.includes('fetch') ||
    toolName.includes('browse') ||
    toolName.includes('scrape')

  let target =
    input.url ||
    input.Url ||
    input.uri ||
    input.link ||
    input.query ||
    input.Query ||
    input.pattern ||
    input.search ||
    input.q ||
    input.target ||
    part.state?.title ||
    toolName

  if (typeof target === 'string') {
    target = target.trim()
    if (target.startsWith('html;') || target.includes('charset=')) {
      target = input.url || input.Url || input.uri || input.path || 'Web Target'
    }
  } else {
    target = String(target || '')
  }

  let domain: string | undefined
  if (target.startsWith('http://') || target.startsWith('https://')) {
    try {
      const parsedUrl = new URL(target)
      domain = parsedUrl.hostname
    } catch {
      // ignore
    }
  } else if (!isFetch) {
    domain = 'Web Search'
  }

  let cleanOutput = rawOutput
  if (cleanOutput.startsWith('html; charset=') || cleanOutput.startsWith('Content-Type:')) {
    const firstNewline = cleanOutput.indexOf('\n')
    if (firstNewline !== -1) {
      cleanOutput = cleanOutput.slice(firstNewline + 1).trim()
    }
  }

  const lines = cleanOutput ? cleanOutput.split('\n') : []
  const charCount = cleanOutput.length

  let byteSizeStr = '0 B'
  if (charCount > 0) {
    byteSizeStr = charCount < 1024 ? `${charCount} B` : `${(charCount / 1024).toFixed(1)} KB`
  }

  return {
    isFetch,
    target,
    domain,
    cleanOutput,
    rawOutput,
    lineCount: cleanOutput ? lines.length : 0,
    charCount,
    byteSizeStr,
  }
}
