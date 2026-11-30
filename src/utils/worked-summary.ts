import type {
  MessagePart,
  MessageInfo,
  ToolPart,
  ReasoningPart,
  TextPart,
  FilePart,
} from '../types/opencode'
import { cleanRawPath } from './path-resolver'

export type ToolKind = 'explore' | 'edit' | 'command' | 'thought' | 'other'

export function classifyTool(tool: string): Exclude<ToolKind, 'thought'> {
  const t = (tool || '').toLowerCase()
  if (
    [
      'read',
      'grep',
      'glob',
      'list',
      'search',
      'find',
      'look_at',
      'view_file',
      'grep_search',
      'find_by_name',
      'cat',
      'session_read',
    ].includes(t)
  ) {
    return 'explore'
  }
  if (
    [
      'edit',
      'write',
      'write_to_file',
      'replace_file_content',
      'multi_replace_file_content',
      'create_file',
      'edit_file',
      'write_file',
      'modify_file',
      'file_editor',
      'str_replace_editor',
      'apply_diff',
      'patch',
      'apply_patch',
      'save_file',
    ].includes(t)
  ) {
    return 'edit'
  }
  if (['bash', 'shell', 'exec', 'run_command'].includes(t)) {
    return 'command'
  }
  return 'other'
}

export const NON_FATAL_TOOL_NAMES = new Set([
  // Web search tools
  'websearch',
  'web_search',
  'search_web',
  'google_search',
  'brave_search',
  'bing_search',
  'ddg_search',
  'duckduckgo_search',
  // Web fetch & scraping tools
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
  // Documentation search & knowledge query tools
  'doc_search',
  'docs_search',
  'search_docs',
  'documentation_search',
  'query_docs',
  'api_docs',
  'context_search',
  // Diagnostic probes
  'ping',
  'check_status',
  'health_check',
])

/**
 * Determines whether a tool failure is exploratory / non-fatal (such as web search / fetch misses,
 * doc search misses, or diagnostic probes) rather than a critical execution error.
 */
export function isNonFatalToolFailure(item: {
  tool: string
  rawPart?: ToolPart
  error?: string
}): boolean {
  const toolLower = (item.tool || '').toLowerCase()
  if (NON_FATAL_TOOL_NAMES.has(toolLower)) {
    return true
  }

  // Check URL in input (e.g. custom web fetch tools)
  const input = (item.rawPart?.state?.input || {}) as Record<string, any>
  const urlCandidate = input.url || input.Url || input.uri || input.link
  if (typeof urlCandidate === 'string') {
    const trimmed = urlCandidate.trim().toLowerCase()
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      return true
    }
  }

  return false
}

export type ToolErrorSeverity = 'warning' | 'error'

export interface ToolErrorClassification {
  severity: ToolErrorSeverity
  kind?: 'guardrail' | 'non_fatal' | 'execution_error'
  tooltip?: string
}

const GUARDRAIL_PREFIX_RE =
  /\[(?:sandboxguard|toolguard|securityguard|policyguard|permissionguard|opencodeguard|guard|hook)\]/i

const GUARDRAIL_PHRASE_RE =
  /\b(?:sandboxguard|blocked\s+(?:bash|command|shell|edit|write|patch|tool|action|operation)|is\s+read-only\s+in\s+jail|read-only\s+in\s+jail|blocked\s+by\s+(?:sandbox|guard|hook|policy|jail|rule|security)|intercepted\s+by\s+(?:sandbox|guard|hook|policy|jail|rule)|(?:action|command|tool|execution|operation)\s+(?:blocked|intercepted)\s+by|auto-?(?:blocked|intercepted|cut)|violates?\s+sandbox|not\s+in\s+allowlist|outside\s+allowed\s+(?:workspace|paths?)|protected\s+path)\b/i

const ALLOWED_LIST_BLOCK_RE =
  /\ballowed:\s+[\w-]+(?:\s*,\s*[\w-]+)+/i

const BLOCK_OR_READONLY_HINT_RE =
  /\b(?:blocked|denied|read-only|not\s+allowed|forbidden|disallowed|rejected)\b/i

/**
 * Identifies intentional safety / sandbox / hook guardrail interceptions
 * (e.g. "[SandboxGuard] blocked bash: ..."). These are expected auto-cutoffs
 * and should surface as amber warnings rather than red execution failures.
 */
export function isGuardrailInterception(text?: string, secondaryText?: string): boolean {
  const combined = [text, secondaryText]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .join('\n')
  if (!combined) return false

  if (GUARDRAIL_PREFIX_RE.test(combined) || GUARDRAIL_PHRASE_RE.test(combined)) {
    return true
  }
  if (ALLOWED_LIST_BLOCK_RE.test(combined) && BLOCK_OR_READONLY_HINT_RE.test(combined)) {
    return true
  }
  return false
}

/**
 * Classifies any failed tool part into 'warning' (amber, suppressed from turn-level
 * red alert) vs 'error' (genuine severe failure).
 */
export function classifyToolError(item: {
  tool: string
  rawPart?: ToolPart
  error?: string
  output?: string
}): ToolErrorClassification {
  const errorText = item.error ?? item.rawPart?.state?.error
  const outputText = item.output ?? item.rawPart?.state?.output

  if (isGuardrailInterception(errorText, outputText)) {
    return {
      severity: 'warning',
      kind: 'guardrail',
      tooltip: 'Intercepted by sandbox guardrail (treated as warning)',
    }
  }

  if (isNonFatalToolFailure(item)) {
    return {
      severity: 'warning',
      kind: 'non_fatal',
      tooltip: 'Non-fatal exploratory tool notice',
    }
  }

  // Subagent delegation calls ('task', 'subagent') that fail mid-turn while the parent
  // turn handles it are surfaced directly on SubagentToolCard as non-fatal notices.
  const toolLower = (item.tool || '').toLowerCase()
  const input = (item.rawPart?.state?.input || {}) as Record<string, any>
  if (
    toolLower === 'task' ||
    toolLower === 'subagent' ||
    Boolean(input.subagent_type || input.subagent)
  ) {
    return {
      severity: 'warning',
      kind: 'non_fatal',
      tooltip: 'Subagent task did not complete',
    }
  }

  return {
    severity: 'error',
    kind: 'execution_error',
  }
}

export type ExploreWarningKind = 'not_found' | 'no_match' | 'blocked' | 'warning'

export function classifyExploreIssue(item: {
  tool: string
  kind: 'file' | 'search'
  status: string
  error?: string
  output?: string
}): { warningKind?: ExploreWarningKind; warningTooltip?: string } {
  const lowerErr = (item.error || '').toLowerCase()
  const lowerOut = (item.output || '').toLowerCase()

  // 1. Check for blocked/permission/hook rejection
  if (
    lowerErr.includes('blocked') ||
    lowerErr.includes('permission denied') ||
    lowerErr.includes('forbidden') ||
    lowerErr.includes('eacces') ||
    lowerErr.includes('interceptor') ||
    lowerErr.includes('denied') ||
    lowerOut.includes('blocked') ||
    lowerOut.includes('permission denied')
  ) {
    return {
      warningKind: 'blocked',
      warningTooltip: 'Action blocked or permission denied',
    }
  }

  // 2. Search miss (grep, glob, search, find)
  if (item.kind === 'search') {
    const isSearchMiss =
      item.status === 'error' ||
      lowerErr.includes('no match') ||
      lowerErr.includes('not found') ||
      lowerOut.includes('no matches') ||
      lowerOut.includes('no files found') ||
      lowerOut.includes('0 results')
    if (isSearchMiss) {
      return {
        warningKind: 'no_match',
        warningTooltip: 'No matches found',
      }
    }
  }

  // 3. File not found / path miss (read, view_file, cat)
  if (item.kind === 'file') {
    const isNotFound =
      item.status === 'error' ||
      lowerErr.includes('enoent') ||
      lowerErr.includes('no such file') ||
      lowerErr.includes('not found')
    if (isNotFound) {
      return {
        warningKind: 'not_found',
        warningTooltip: 'File not found',
      }
    }
  }

  // 4. Other error in explore
  if (item.status === 'error') {
    return {
      warningKind: 'warning',
      warningTooltip: item.error ? String(item.error).slice(0, 100) : 'Exploration notice',
    }
  }

  return {}
}

export interface ExploreItem {
  partId: string
  tool: string
  pathOrQuery: string
  fullPath?: string
  lineRange?: string
  kind: 'file' | 'search'
  status: 'pending' | 'running' | 'completed' | 'error'
  error?: string
  output?: string
  warningKind?: ExploreWarningKind
  warningTooltip?: string
}

export interface CommandItem {
  partId: string
  command: string
  outputPreview?: string
  status: 'pending' | 'running' | 'completed' | 'error'
  error?: string
  warningKind?: 'guardrail' | 'warning'
  warningTooltip?: string
}

export interface ThoughtItem {
  partId: string
  text: string
  durationMs?: number
}

export interface OtherItem {
  partId: string
  tool: string
  title: string
  status: 'pending' | 'running' | 'completed' | 'error'
  warningKind?: 'guardrail' | 'non_fatal'
  warningTooltip?: string
  rawPart: ToolPart
}

export interface EditItem {
  partId: string
  tool: string
  filePath: string
  fileName: string
  relativeDir: string
  status: 'added' | 'deleted' | 'modified'
  additions: number
  deletions: number
  unified: string
  source: 'metadata' | 'output' | 'strings' | 'write' | 'empty'
  toolStatus: 'pending' | 'running' | 'completed' | 'error'
  error?: string
  warningKind?: 'guardrail' | 'warning'
  warningTooltip?: string
  rawPart: ToolPart
}

export type WorkGroup =
  | { kind: 'explore'; items: ExploreItem[]; collapsedDefault: true }
  | { kind: 'command'; items: CommandItem[]; collapsedDefault: true }
  | { kind: 'thought'; items: ThoughtItem[]; durationMs: number; collapsedDefault: true }
  | { kind: 'other'; items: OtherItem[]; collapsedDefault: true }
  | { kind: 'edit'; item: EditItem }

export interface WorkedTurn {
  hasWork: boolean
  durationMs: number
  isLive: boolean
  isAborted?: boolean
  finish?: string
  createdTime?: number
  completedTime?: number
  answerParts: TextPart[]
  fileParts: FilePart[]
  groups: WorkGroup[]
  totalWorkItems: number
  hasError: boolean
  hasRealError: boolean
  hasWarnings: boolean
  realErrorCount: number
  warningCount: number
}

/**
 * Format duration label per Prometheus spec:
 * "Worked for 32s", "Worked for 4m", "Working for 12s", "Worked for 32s (Aborted)"
 */
export function formatWorkedLabel(
  ms: number,
  isLive: boolean,
  finish?: string,
  isAborted?: boolean,
  phase?: 'thinking' | 'working'
): string {
  const sec = Math.max(0, Math.round(ms / 1000))
  let body = ''
  if (sec < 60) {
    body = `${sec}s`
  } else {
    const mins = Math.floor(sec / 60)
    const rem = sec % 60
    body = rem === 0 ? `${mins}m` : `${mins}m ${rem}s`
  }
  if (isLive) {
    return phase === 'thinking' ? `Thinking for ${body}` : `Working for ${body}`
  }
  if (finish === 'abort' || isAborted) {
    return `Worked for ${body} (Aborted)`
  }
  return `Worked for ${body}`
}

/**
 * Normalizes a file path into fileName and directory, stripping tool execution banners,
 * git status prefixes, and URI artifacts.
 */
export function normalizePath(rawPath?: string): {
  filePath: string
  fileName: string
  relativeDir: string
} {
  if (!rawPath) {
    return { filePath: '', fileName: 'Unknown file', relativeDir: '' }
  }
  const cleaned = cleanRawPath(rawPath)
  const normalized = cleaned ? cleaned.replace(/\\/g, '/') : rawPath.replace(/\\/g, '/').trim()
  const segments = normalized.split('/').filter(Boolean)
  const fileName = segments.pop() || normalized
  const relativeDir = segments.slice(-2).join('/')
  return {
    filePath: normalized,
    fileName,
    relativeDir,
  }
}

/**
 * Count diff lines: additions (+) and deletions (-)
 */
export function countDiffLines(unified: string): { additions: number; deletions: number } {
  let additions = 0
  let deletions = 0
  if (!unified || typeof unified !== 'string') {
    return { additions, deletions }
  }
  const lines = unified.split('\n')
  for (const line of lines) {
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('\\')) continue
    if (line.startsWith('+')) additions++
    else if (line.startsWith('-')) deletions++
  }
  return { additions, deletions }
}

/**
 * Extract edit item from a ToolPart
 */
export function extractEditItem(part: ToolPart): EditItem {
  const input = part.state?.input || {}
  const output = part.state?.output || ''
  const metadata = part.state?.metadata || {}
  const toolName = (part.tool || '').toLowerCase()
  const filediff = (metadata.filediff || {}) as Record<string, any>
  const rawPath =
    filediff.file ||
    input.filePath ||
    input.path ||
    input.TargetFile ||
    input.target_file ||
    input.file ||
    input.file_path ||
    input.filename ||
    part.state?.title ||
    'modified-file'

  const { filePath, fileName, relativeDir } = normalizePath(rawPath)
  let status: 'added' | 'deleted' | 'modified' =
    toolName === 'write' || toolName === 'write_to_file' || toolName === 'create_file' ? 'added' : 'modified'

  let unified = ''
  let source: EditItem['source'] = 'empty'

  // 1. metadata or input patch / diff / filediff
  const metaDiff =
    filediff.patch ||
    filediff.diff ||
    metadata.patch ||
    metadata.diff ||
    metadata.unifiedDiff ||
    input.diff ||
    input.patch
  if (typeof metaDiff === 'string' && (metaDiff.includes('@@') || metaDiff.startsWith('---') || metaDiff.startsWith('diff '))) {
    unified = metaDiff.trim()
    source = 'metadata'
  }

  // 2. output diff
  if (!unified && typeof output === 'string' && (output.includes('@@ ') || (output.includes('--- ') && output.includes('+++ ')))) {
    unified = output.trim()
    source = 'output'
  }

  // 3. input oldString / newString (or targetContent / replacementContent)
  if (!unified) {
    const oldStr =
      input.oldString ?? input.old_string ?? input.oldText ?? input.targetContent
    const newStr =
      input.newString ?? input.new_string ?? input.newText ?? input.replacementContent

    if (typeof oldStr === 'string' || typeof newStr === 'string') {
      const oldLines = typeof oldStr === 'string' ? oldStr.split('\n') : []
      const newLines = typeof newStr === 'string' ? newStr.split('\n') : []
      const delLines = oldLines.map((l) => `-${l}`).join('\n')
      const addLines = newLines.map((l) => `+${l}`).join('\n')
      unified = `--- a/${filePath}\n+++ b/${filePath}\n@@ -1,${Math.max(1, oldLines.length)} +1,${Math.max(1, newLines.length)} @@\n${delLines ? delLines + '\n' : ''}${addLines}`
      source = 'strings'
    }
  }

  // 4. write contents
  if (!unified) {
    const contents = input.contents ?? input.content ?? input.CodeContent
    if (typeof contents === 'string') {
      const lines = contents.split('\n')
      const addLines = lines.map((l: string) => `+${l}`).join('\n')
      unified = `--- /dev/null\n+++ b/${filePath}\n@@ -0,0 +1,${lines.length} @@\n${addLines}`
      source = 'write'
      status = 'added'
    }
  }

  // 5. line counts
  let { additions, deletions } = countDiffLines(unified)
  if (additions === 0 && deletions === 0) {
    if (typeof filediff.additions === 'number') additions = filediff.additions
    if (typeof filediff.deletions === 'number') deletions = filediff.deletions
    if (typeof input.additions === 'number') additions = input.additions
    if (typeof input.deletions === 'number') deletions = input.deletions
  }

  const toolStatus = part.state?.status || 'completed'
  const editIssue =
    toolStatus === 'error'
      ? classifyToolError({
          tool: toolName,
          rawPart: part,
          error: part.state?.error,
          output: typeof output === 'string' ? output : undefined,
        })
      : null

  return {
    partId: part.id,
    tool: toolName,
    filePath,
    fileName,
    relativeDir,
    status,
    additions,
    deletions,
    unified,
    source,
    toolStatus,
    error: part.state?.error,
    warningKind: editIssue?.severity === 'warning' ? 'guardrail' : undefined,
    warningTooltip: editIssue?.severity === 'warning' ? editIssue.tooltip : undefined,
    rawPart: part,
  }
}

/**
 * Splits <think> tags from text if present
 */
function splitThinkTags(raw: string): { thoughts: string[]; cleanText: string } {
  if (!raw.includes('<think>')) {
    return { thoughts: [], cleanText: raw }
  }
  const thoughts: string[] = []
  const cleanText = raw.replace(/<think>([\s\S]*?)(?:<\/think>|$)/gi, (_, thought) => {
    if (thought.trim()) {
      thoughts.push(thought.trim())
    }
    return ''
  }).trim()
  return { thoughts, cleanText }
}

/**
 * Main Partition Function:
 * Partitions an assistant message turn into a WorkedTurn structure.
 * Consecutive explores, commands, thoughts are merged into groups.
 * Every edit item is its own group.
 * The answer text parts render below the WorkedSummaryCard.
 */
export function partitionAssistantTurn(
  parts: MessagePart[],
  info?: MessageInfo,
  now = Date.now(),
  isSessionBusy?: boolean
): WorkedTurn {
  const answerParts: TextPart[] = []
  const fileParts: FilePart[] = []
  const groups: WorkGroup[] = []

  // Find the index of the last tool part across all parts and detect any open tools
  let lastToolIndex = -1
  let hasOpenTools = false
  for (let i = parts.length - 1; i >= 0; i--) {
    if (parts[i].type === 'tool') {
      if (lastToolIndex === -1) {
        lastToolIndex = i
      }
      const tp = parts[i] as ToolPart
      if (tp.state?.status === 'pending' || tp.state?.status === 'running') {
        hasOpenTools = true
      }
    }
  }

  let currentExploreGroup: { kind: 'explore'; items: ExploreItem[]; collapsedDefault: true } | null = null
  let currentCommandGroup: { kind: 'command'; items: CommandItem[]; collapsedDefault: true } | null = null
  let currentThoughtGroup: { kind: 'thought'; items: ThoughtItem[]; durationMs: number; collapsedDefault: true } | null = null
  let currentOtherGroup: { kind: 'other'; items: OtherItem[]; collapsedDefault: true } | null = null

  const flushCurrent = () => {
    if (currentExploreGroup && currentExploreGroup.items.length > 0) {
      groups.push(currentExploreGroup)
      currentExploreGroup = null
    }
    if (currentCommandGroup && currentCommandGroup.items.length > 0) {
      groups.push(currentCommandGroup)
      currentCommandGroup = null
    }
    if (currentThoughtGroup && currentThoughtGroup.items.length > 0) {
      groups.push(currentThoughtGroup)
      currentThoughtGroup = null
    }
    if (currentOtherGroup && currentOtherGroup.items.length > 0) {
      groups.push(currentOtherGroup)
      currentOtherGroup = null
    }
  }

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]

    if (part.type === 'file') {
      fileParts.push(part as FilePart)
      continue
    }

    if (part.type === 'reasoning') {
      const rp = part as ReasoningPart
      const durationMs =
        rp.time?.start && rp.time?.end ? Math.max(0, rp.time.end - rp.time.start) : 0
      const thoughtItem: ThoughtItem = {
        partId: rp.id,
        text: rp.text || '',
        durationMs,
      }

      if (currentThoughtGroup) {
        currentThoughtGroup.items.push(thoughtItem)
        currentThoughtGroup.durationMs += durationMs
      } else {
        flushCurrent()
        currentThoughtGroup = {
          kind: 'thought',
          items: [thoughtItem],
          durationMs,
          collapsedDefault: true,
        }
      }
      continue
    }

    if (part.type === 'text') {
      const tp = part as TextPart
      const rawText = tp.text || ''
      if (!rawText.trim()) continue

      // If this text occurred BEFORE or BETWEEN tool executions (i < lastToolIndex),
      // OR if tools are still actively running/pending, it is intermediate reasoning/monologue.
      const isIntermediateMonologue =
        lastToolIndex !== -1 && (i < lastToolIndex || hasOpenTools)

      if (isIntermediateMonologue) {
        const { thoughts, cleanText } = splitThinkTags(rawText)
        const monologueItems: string[] = [...thoughts]
        if (cleanText.trim()) {
          monologueItems.push(cleanText.trim())
        }

        for (let idx = 0; idx < monologueItems.length; idx++) {
          const thText = monologueItems[idx]
          const thoughtItem: ThoughtItem = {
            partId: `${part.id}_thought_${idx}`,
            text: thText,
            durationMs: 0,
          }

          if (currentThoughtGroup) {
            currentThoughtGroup.items.push(thoughtItem)
          } else {
            flushCurrent()
            currentThoughtGroup = {
              kind: 'thought',
              items: [thoughtItem],
              durationMs: 0,
              collapsedDefault: true,
            }
          }
        }
      } else {
        // Text occurring AFTER all tool executions (or turn with no tools).
        // Extract any <think> tags to thought stream, and remaining text is the FINAL REPORT!
        const { thoughts, cleanText } = splitThinkTags(rawText)
        if (thoughts.length > 0) {
          for (let idx = 0; idx < thoughts.length; idx++) {
            const thText = thoughts[idx]
            const thoughtItem: ThoughtItem = {
              partId: `${part.id}_think_${idx}`,
              text: thText,
              durationMs: 0,
            }

            if (currentThoughtGroup) {
              currentThoughtGroup.items.push(thoughtItem)
            } else {
              flushCurrent()
              currentThoughtGroup = {
                kind: 'thought',
                items: [thoughtItem],
                durationMs: 0,
                collapsedDefault: true,
              }
            }
          }
        }

        if (cleanText.trim()) {
          answerParts.push({
            ...tp,
            text: cleanText,
          })
        }
      }
      continue
    }

    if (part.type === 'tool') {
      const tp = part as ToolPart
      const kind = classifyTool(tp.tool)
      const input = tp.state?.input || {}
      const status = tp.state?.status || 'completed'

      if (kind === 'edit') {
        flushCurrent()
        const editItem = extractEditItem(tp)
        groups.push({
          kind: 'edit',
          item: editItem,
        })
        continue
      }

      if (kind === 'explore') {
        if (currentCommandGroup || currentThoughtGroup || currentOtherGroup) {
          flushCurrent()
        }
        const toolLower = (tp.tool || '').toLowerCase()
        const isSearch = [
          'grep',
          'glob',
          'find',
          'search',
          'grep_search',
          'find_by_name',
          'search_web',
        ].includes(toolLower)

        const rawTarget = isSearch
          ? input.pattern || input.query || input.Query || input.Pattern || input.search || tp.state?.title || 'search'
          : input.filePath || input.path || input.AbsolutePath || input.file || tp.state?.title || 'file'

        const pathOrQuery = isSearch ? String(rawTarget) : normalizePath(String(rawTarget)).fileName

        let lineRange: string | undefined = undefined
        if (!isSearch) {
          const s = input.start_line ?? input.StartLine ?? input.startLine ?? input.offset
          const e = input.end_line ?? input.EndLine ?? input.endLine ?? (input.offset != null && input.limit != null ? Number(input.offset) + Number(input.limit) : undefined)
          if (s != null && e != null) {
            lineRange = `L${s}-${e}`
          } else if (s != null) {
            lineRange = `L${s}`
          } else if (input.line != null) {
            lineRange = `L${input.line}`
          } else if (typeof tp.state?.title === 'string') {
            const m = tp.state.title.match(/#L(\d+(?:-\d+)?)/i)
            if (m) lineRange = m[1].toUpperCase()
          }
        }

        const { warningKind, warningTooltip } = classifyExploreIssue({
          tool: tp.tool,
          kind: isSearch ? 'search' : 'file',
          status,
          error: tp.state?.error,
          output: tp.state?.output,
        })

        const exploreItem: ExploreItem = {
          partId: tp.id,
          tool: tp.tool,
          pathOrQuery,
          fullPath: isSearch ? undefined : String(rawTarget),
          lineRange,
          kind: isSearch ? 'search' : 'file',
          status,
          error: tp.state?.error,
          output: tp.state?.output,
          warningKind,
          warningTooltip,
        }

        if (!currentExploreGroup) {
          currentExploreGroup = {
            kind: 'explore',
            items: [],
            collapsedDefault: true,
          }
        }
        currentExploreGroup.items.push(exploreItem)
        continue
      }

      if (kind === 'command') {
        if (currentExploreGroup || currentThoughtGroup || currentOtherGroup) {
          flushCurrent()
        }
        const cmd = input.command || input.cmd || input.CommandLine || tp.state?.title || 'command'
        const cmdIssue =
          status === 'error'
            ? classifyToolError({
                tool: tp.tool,
                rawPart: tp,
                error: tp.state?.error,
                output: tp.state?.output,
              })
            : null
        const commandItem: CommandItem = {
          partId: tp.id,
          command: String(cmd),
          outputPreview: tp.state?.output || tp.state?.error,
          status,
          error: tp.state?.error,
          warningKind: cmdIssue?.severity === 'warning' ? 'guardrail' : undefined,
          warningTooltip: cmdIssue?.severity === 'warning' ? cmdIssue.tooltip : undefined,
        }

        if (!currentCommandGroup) {
          currentCommandGroup = {
            kind: 'command',
            items: [],
            collapsedDefault: true,
          }
        }
        currentCommandGroup.items.push(commandItem)
        continue
      }

      // Other tools
      if (currentExploreGroup || currentCommandGroup || currentThoughtGroup) {
        flushCurrent()
      }
      const otherIssue =
        status === 'error'
          ? classifyToolError({
              tool: tp.tool,
              rawPart: tp,
              error: tp.state?.error,
              output: tp.state?.output,
            })
          : null
      const otherItem: OtherItem = {
        partId: tp.id,
        tool: tp.tool,
        title: tp.state?.title || tp.tool,
        status,
        warningKind:
          otherIssue?.severity === 'warning'
            ? otherIssue.kind === 'guardrail'
              ? 'guardrail'
              : 'non_fatal'
            : undefined,
        warningTooltip: otherIssue?.severity === 'warning' ? otherIssue.tooltip : undefined,
        rawPart: tp,
      }
      if (!currentOtherGroup) {
        currentOtherGroup = {
          kind: 'other',
          items: [],
          collapsedDefault: true,
        }
      }
      currentOtherGroup.items.push(otherItem)
    }
  }

  flushCurrent()

  const hasOpenReasoning = parts.some((p) => {
    if (p.type !== 'reasoning') return false
    const rp = p as ReasoningPart
    return !rp.time?.end && Boolean(rp.time?.start || (rp.text || '').trim())
  })

  // Check abort and completion signals
  const isAborted =
    info?.finish === 'abort' ||
    info?.error?.name === 'MessageAbortedError' ||
    info?.error?.data?.message === 'Aborted'

  const hasFinishSignal = Boolean(info?.finish)
  const hasErrorInfo = Boolean(info?.error)
  const isExplicitlyDone = hasFinishSignal || hasErrorInfo || Boolean(info?.time?.completed)

  const hasRunningTools = parts.some(
    (p) =>
      p.type === 'tool' &&
      ((p as ToolPart).state?.status === 'running' || (p as ToolPart).state?.status === 'pending')
  )

  const created = info?.time?.created
  const completed = info?.time?.completed

  // Live when the turn is not explicitly finished AND either:
  // - the session is busy/unknown and this message has no completed time, or
  // - a part is still open (reasoning without end, or a pending/running tool).
  // Explicit idle + no open part stays not-live (orphans / crash-before-token).
  const isLive =
    !isExplicitlyDone &&
    ((isSessionBusy !== false && (hasRunningTools || (Boolean(created) && !completed))) ||
      ((hasOpenReasoning || hasRunningTools) && isSessionBusy === false))

  // Duration calculation
  let durationMs = 0
  if (created && completed) {
    durationMs = Math.max(0, completed - created)
  } else if (isLive && created) {
    durationMs = Math.max(0, now - created)
  } else {
    // For finished/aborted/stalled turns without completed timestamp:
    // Determine the latest timestamp recorded across all parts
    let latestPartTime = created || 0
    for (const p of parts) {
      if (p.type === 'tool') {
        const tp = p as ToolPart
        const t = tp.state?.time
        if (t?.end && t.end > latestPartTime) latestPartTime = t.end
        else if (t?.start && t.start > latestPartTime) latestPartTime = t.start
      } else if (p.type === 'reasoning') {
        const rp = p as ReasoningPart
        const t = rp.time
        if (t?.end && t.end > latestPartTime) latestPartTime = t.end
      } else if (p.type === 'text') {
        const tp = p as any
        const t = tp.time
        if (t?.end && t.end > latestPartTime) latestPartTime = t.end
        else if (t?.start && t.start > latestPartTime) latestPartTime = t.start
      }
    }

    if (created && latestPartTime > created) {
      durationMs = Math.max(0, latestPartTime - created)
    } else {
      // Fallback sum of tool/thought times
      let sumMs = 0
      for (const g of groups) {
        if (g.kind === 'thought') sumMs += g.durationMs
        else if (g.kind === 'edit') {
          const t = g.item.rawPart.state?.time
          if (t?.start && t?.end) sumMs += Math.max(0, t.end - t.start)
        }
      }
      durationMs = sumMs
    }
  }

  const hasWork = groups.length > 0 || fileParts.length > 0

  if (!hasWork) {
    return {
      hasWork: false,
      durationMs: isLive ? durationMs : 0,
      isLive,
      answerParts,
      fileParts,
      groups: [],
      totalWorkItems: 0,
      hasError: false,
      hasRealError: false,
      hasWarnings: false,
      realErrorCount: 0,
      warningCount: 0,
    }
  }

  // Differentiate true execution errors (turn/relay crashes, real failed commands/edits, critical tool errors)
  // from sandbox/hook guardrail interceptions and benign exploration/web/subagent notices.
  const hasTurnError = Boolean(info?.error) && !isAborted
  let realErrorCount = hasTurnError ? 1 : 0
  let warningCount = 0

  for (const g of groups) {
    if (g.kind === 'command') {
      for (const c of g.items) {
        if (c.status !== 'error') continue
        if (c.warningKind) warningCount += 1
        else realErrorCount += 1
      }
    } else if (g.kind === 'edit') {
      if (g.item.toolStatus === 'error') {
        if (g.item.warningKind) warningCount += 1
        else realErrorCount += 1
      }
    } else if (g.kind === 'other') {
      for (const o of g.items) {
        if (o.status !== 'error') continue
        if (o.warningKind || classifyToolError(o).severity === 'warning') {
          warningCount += 1
        } else {
          realErrorCount += 1
        }
      }
    } else if (g.kind === 'explore') {
      for (const item of g.items) {
        if (item.status === 'error' || Boolean(item.warningKind)) {
          warningCount += 1
        }
      }
    }
  }

  const hasRealError = realErrorCount > 0
  const hasWarnings = warningCount > 0
  const hasError = hasRealError

  let totalWorkItems = 0
  for (const g of groups) {
    if (g.kind === 'edit') totalWorkItems += 1
    else totalWorkItems += g.items.length
  }

  return {
    hasWork,
    durationMs,
    isLive,
    isAborted,
    finish: info?.finish,
    createdTime: created,
    completedTime: completed,
    answerParts,
    fileParts,
    groups,
    totalWorkItems,
    hasError,
    hasRealError,
    hasWarnings,
    realErrorCount,
    warningCount,
  }
}
