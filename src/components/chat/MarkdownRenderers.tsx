import { useState, useCallback, useRef } from 'react'
import { Copy, Check, Network } from 'lucide-react'
import type { ToolPart, MessagePart } from '../../types/opencode'
import { extractFileTarget, isExternalHttpUrl } from './markdown-links'
import { tr } from '../../utils/i18n'

// Format token counters compactly (e.g. 1.2k, 2.4M) for assistant message badges.
export function formatTokens(n: number | undefined): string {
  if (!n) return '0'
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`
  return n.toLocaleString()
}

// Resolve badge styling, initial, and display label from an assistant message's agent name.
export function getAgentBadge(agent?: string) {
  const name = (agent || '').toLowerCase()
  if (name.includes('sisyphus')) {
    return {
      bg: 'bg-zinc-800 text-zinc-200',
      initial: 'S',
      label: agent || 'Sisyphus',
      accent: 'border-l-sky-500',
    }
  }
  if (name.includes('atlas')) {
    return {
      bg: 'bg-zinc-800 text-zinc-200',
      initial: 'A',
      label: agent || 'Atlas',
      accent: 'border-l-sky-500',
    }
  }
  if (name.includes('build')) {
    return {
      bg: 'bg-zinc-800 text-zinc-200',
      initial: 'B',
      label: agent || 'build',
      accent: 'border-l-sky-500',
    }
  }
  if (name.includes('plan')) {
    return {
      bg: 'bg-zinc-800 text-zinc-200',
      initial: 'P',
      label: agent || 'plan',
      accent: 'border-l-sky-500',
    }
  }
  if (name.includes('scout')) {
    return {
      bg: 'bg-zinc-800 text-zinc-200',
      initial: 'S',
      label: agent || 'scout',
      accent: 'border-l-sky-500',
    }
  }
  if (name.includes('compaction')) {
    return {
      bg: 'bg-zinc-800 text-zinc-200',
      initial: 'C',
      label: 'Compaction Engine',
      accent: 'border-l-sky-500',
    }
  }
  if (name.includes('prometheus')) {
    return {
      bg: 'bg-zinc-800 text-zinc-200',
      initial: 'P',
      label: agent || 'Prometheus',
      accent: 'border-l-sky-500',
    }
  }
  return {
    bg: 'bg-zinc-800 text-zinc-200',
    initial: (agent?.charAt(0) || 'B').toUpperCase(),
    label: agent || 'build',
    accent: 'border-l-sky-500',
  }
}

// Segment produced when splitting inline <think> tags out of assistant text.
export interface ContentSegment {
  type: 'text' | 'think'
  content: string
}

// Split raw assistant text into interleaved plain-text and <think> reasoning segments.
export function parseThinkingFromText(rawText: string): ContentSegment[] {
  if (!rawText.includes('<think>') && !rawText.includes('</think>')) {
    return [{ type: 'text', content: rawText }]
  }

  const regex = /<think>([\s\S]*?)(?:<\/think>|$)/gi
  const segments: ContentSegment[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = regex.exec(rawText)) !== null) {
    if (match.index > lastIndex) {
      const before = rawText.slice(lastIndex, match.index)
      if (before.trim()) {
        segments.push({ type: 'text', content: before })
      }
    }
    const thinkContent = match[1]
    if (thinkContent.trim() || rawText.includes('<think>')) {
      segments.push({ type: 'think', content: thinkContent })
    }
    lastIndex = match.index + match[0].length
  }

  if (lastIndex < rawText.length) {
    const after = rawText.slice(lastIndex)
    if (after.trim()) {
      segments.push({ type: 'text', content: after })
    }
  }

  return segments.length > 0 ? segments : [{ type: 'text', content: rawText }]
}

function extractTextFromChildren(children: any): string {
  if (typeof children === 'string') return children
  if (typeof children === 'number') return String(children)
  if (!children) return ''
  if (Array.isArray(children)) {
    return children.map(extractTextFromChildren).join('')
  }
  if (children.props && children.props.children) {
    return extractTextFromChildren(children.props.children)
  }
  return ''
}

interface MarkdownCodeBlockProps {
  children?: React.ReactNode
  isZenMode?: boolean
  node?: any
  [key: string]: any
}

function MarkdownCodeBlock({ children, isZenMode, node: _node, ...props }: MarkdownCodeBlockProps) {
  const [copied, setCopied] = useState(false)
  const preRef = useRef<HTMLPreElement>(null)

  const handleCopy = useCallback(async (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()

    let text = ''
    if (preRef.current) {
      text = preRef.current.textContent ?? extractTextFromChildren(children)
    } else {
      text = extractTextFromChildren(children)
    }

    if (!text) return

    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text)
      } else {
        const textarea = document.createElement('textarea')
        textarea.value = text
        textarea.style.position = 'fixed'
        textarea.style.opacity = '0'
        document.body.appendChild(textarea)
        textarea.select()
        document.execCommand('copy')
        document.body.removeChild(textarea)
      }
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch (err) {
      console.warn('Failed to copy code block content', err)
    }
  }, [children])

  // Detect code language if specified
  let language = ''
  if (children && typeof children === 'object' && 'props' in (children as any)) {
    const codeClassName = (children as any).props?.className || ''
    const match = /language-([a-zA-Z0-9_\-]+)/.exec(codeClassName)
    if (match) {
      language = match[1]
    }
  }

  return (
    <div className="group/code-block relative my-3 rounded-xl bg-[#13141c] border border-[#262836] overflow-hidden shadow-sm">
      {/* Top Header Bar: Clean single header with language tag on the left and copy button on the right */}
      <div className="flex items-center justify-between px-3.5 py-1.5 bg-[#171924]/80 border-b border-[#242636] text-xs select-none">
        <span className="font-mono text-[10px] font-medium text-zinc-400 uppercase tracking-wider">
          {language || 'text'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className={`flex items-center gap-1 px-2 py-0.5 rounded font-sans text-xs transition-colors cursor-pointer select-none ${
            copied
              ? 'bg-emerald-500/20 text-emerald-300'
              : 'hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200'
          }`}
          title={copied ? tr('已复制', 'Copied', 'Kopiert') : tr('复制代码/文本', 'Copy code/text', 'Code/Text kopieren')}
          aria-label={copied ? 'Copied' : 'Copy code'}
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="text-[11px] font-medium text-emerald-300">
                {tr('已复制', 'Copied', 'Kopiert')}
              </span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              <span className="text-[11px] font-medium text-zinc-300">
                {tr('复制', 'Copy', 'Kopieren')}
              </span>
            </>
          )}
        </button>
      </div>

      <pre
        ref={preRef}
        className={`!m-0 !border-0 !bg-transparent !rounded-none overflow-x-auto font-mono text-zinc-300 ${
          isZenMode ? 'p-4 text-xs sm:text-sm leading-relaxed' : 'p-3 text-xs leading-relaxed'
        }`}
        {...props}
      >
        {children}
      </pre>
    </div>
  )
}

const MD_LINK_CLASS =
  'text-[var(--md-link,#5FA3EC)] no-underline hover:underline underline-offset-4 hover:brightness-115 font-medium transition-all cursor-pointer'

// Build custom ReactMarkdown element renderers with themed styles, code copy, session jumps, and file preview links.
export function createMarkdownComponents(isZenMode?: boolean, onOpenFile?: (target: string) => void) {
  return {
    table: ({ children, ...props }: any) => (
      <div className="my-3 overflow-x-auto rounded-[10px] border border-[var(--md-table-border,#282E3A)] bg-[var(--md-table-bg,#161920)]">
        <table className="w-full border-collapse text-left text-xs sm:text-[13px] text-[var(--md-body,#C5CCD6)]" {...props}>
          {children}
        </table>
      </div>
    ),
    thead: ({ children, ...props }: any) => (
      <thead className="bg-[var(--md-table-header-bg,#1A1E27)] border-b border-[var(--md-table-border,#282E3A)] text-[var(--md-bold,#DFE5EE)] font-medium" {...props}>
        {children}
      </thead>
    ),
    tbody: ({ children, ...props }: any) => (
      <tbody className="md-table-body" {...props}>
        {children}
      </tbody>
    ),
    tr: ({ children, ...props }: any) => (
      <tr className="md-table-row transition-colors" {...props}>
        {children}
      </tr>
    ),
    th: ({ children, ...props }: any) => (
      <th className="px-4 py-3 text-left text-xs sm:text-[13px] font-medium text-[var(--md-bold,#DFE5EE)] opacity-90 whitespace-nowrap tracking-wide" {...props}>
        {children}
      </th>
    ),
    td: ({ children, ...props }: any) => (
      <td className="px-4 py-2.5 text-xs sm:text-[13px] text-[var(--md-body,#C5CCD6)] leading-relaxed font-normal" {...props}>
        {children}
      </td>
    ),
    h1: ({ children, ...props }: any) => (
      <h1 className="text-base sm:text-lg lg:text-xl font-bold text-[var(--md-heading,#66A6F0)] mt-5 mb-2.5 pb-1 border-b border-[color-mix(in_srgb,var(--md-heading,#66A6F0)_20%,transparent)] tracking-tight" {...props}>
        {children}
      </h1>
    ),
    h2: ({ children, ...props }: any) => (
      <h2 className="text-sm sm:text-base lg:text-lg font-bold text-[var(--md-heading,#66A6F0)] mt-4 mb-2 pb-0.5 border-b border-[color-mix(in_srgb,var(--md-heading,#66A6F0)_15%,transparent)] tracking-tight" {...props}>
        {children}
      </h2>
    ),
    h3: ({ children, ...props }: any) => (
      <h3 className="text-xs sm:text-sm lg:text-base font-semibold text-[var(--md-heading,#66A6F0)] mt-3.5 mb-1.5 tracking-tight flex items-center gap-1.5 flex-wrap" {...props}>
        {children}
      </h3>
    ),
    h4: ({ children, ...props }: any) => (
      <h4 className="text-xs sm:text-sm font-semibold text-[color-mix(in_srgb,var(--md-heading,#66A6F0)_86%,var(--md-body,#D8E4F2))] mt-3 mb-1 tracking-tight" {...props}>
        {children}
      </h4>
    ),
    h5: ({ children, ...props }: any) => (
      <h5 className="text-xs font-semibold text-[color-mix(in_srgb,var(--md-heading,#66A6F0)_82%,var(--md-body,#D8E4F2))] mt-2.5 mb-1 tracking-tight" {...props}>
        {children}
      </h5>
    ),
    h6: ({ children, ...props }: any) => (
      <h6 className="text-xs font-medium text-[color-mix(in_srgb,var(--md-heading,#66A6F0)_78%,var(--md-body,#D8E4F2))] mt-2 mb-1 tracking-tight" {...props}>
        {children}
      </h6>
    ),
    strong: ({ children, ...props }: any) => (
      <strong className="font-semibold text-[var(--md-bold,#F0F6FC)]" {...props}>
        {children}
      </strong>
    ),
    p: ({ children, ...props }: any) => (
      <p className="my-2 leading-relaxed text-[var(--md-body,#D8E4F2)]" {...props}>
        {children}
      </p>
    ),
    ul: ({ children, ...props }: any) => (
      <ul className="my-2.5 ml-4 sm:ml-5 list-disc space-y-1.5 text-[var(--md-body,#D8E4F2)] text-xs sm:text-sm marker:text-[var(--md-marker,#6B8FB5)]" {...props}>
        {children}
      </ul>
    ),
    ol: ({ children, ...props }: any) => (
      <ol className="my-2.5 ml-4 sm:ml-5 list-decimal space-y-1.5 text-[var(--md-body,#D8E4F2)] text-xs sm:text-sm marker:text-[var(--md-marker,#6B8FB5)]" {...props}>
        {children}
      </ol>
    ),
    li: ({ children, ...props }: any) => (
      <li className="leading-relaxed pl-1" {...props}>
        {children}
      </li>
    ),
    hr: ({ ...props }: any) => (
      <hr className="my-3 border-t border-zinc-800" {...props} />
    ),
    blockquote: ({ children, ...props }: any) => (
      <blockquote className="my-2.5 pl-3 border-l-2 border-[var(--md-blockquote-border,#758BA3)] text-[color-mix(in_srgb,var(--md-body,#D8E4F2)_78%,#71717a)] italic bg-zinc-900/40 py-1 rounded-r text-xs sm:text-sm" {...props}>
        {children}
      </blockquote>
    ),
    pre: ({ children, node, ...props }: any) => (
      <MarkdownCodeBlock isZenMode={isZenMode} node={node} {...props}>
        {children}
      </MarkdownCodeBlock>
    ),
    code: ({ className, children, ...props }: any) => {
      const isInline = !className
      const textContent = typeof children === 'string' ? children.trim() : ''
      const isFile = isInline && Boolean(onOpenFile) && Boolean(extractFileTarget(undefined, textContent))

      return isInline ? (
        <code
          onClick={
            isFile && onOpenFile
              ? (e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  onOpenFile(textContent)
                }
              : undefined
          }
          className={`inline-block align-baseline bg-[var(--md-code-bg,#20232B)] text-[var(--md-code-text,#C9D2DD)] border border-[var(--md-code-border,transparent)] px-1.5 py-0.5 rounded-[5px] font-mono font-medium ${
            isFile
              ? 'cursor-pointer hover:brightness-125 transition-all'
              : ''
          } ${
            isZenMode ? 'text-xs sm:text-[13px]' : 'text-[11px] sm:text-xs'
          }`}
          title={
            isFile
              ? tr(
                  '点击在浮窗中查看文件',
                  'Click to view file in floating window',
                  'Klicken, um Datei im Fenster anzuzeigen'
                )
              : undefined
          }
          {...props}
        >
          {children}
        </code>
      ) : (
        <code className={className} {...props}>
          {children}
        </code>
      )
    },
    a: ({ href, children }: any) => {
      const normalizedHref = String(href || '').trim()
      if (
        normalizedHref.startsWith('sidecar://swarm/swarm_board') ||
        normalizedHref.startsWith('opencode://swarm')
      ) {
        return (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault()
              e.stopPropagation()
              window.dispatchEvent(
                new CustomEvent('opencode:open-swarm-panel', { detail: { tab: 'overview' } })
              )
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 my-0.5 rounded-lg bg-[#171923] hover:bg-violet-950/60 border border-[#2c3144] hover:border-violet-500/50 text-zinc-100 hover:text-violet-100 text-xs font-medium transition-colors cursor-pointer shadow-xs align-middle"
            title={tr('在右侧边栏打开 Swarm 蜂群面板', 'Open the Swarm UI in Right Side Panel')}
          >
            <Network className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>{children || 'Open the Swarm UI'}</span>
          </button>
        )
      }

      const isSessionLink =
        Boolean(href) &&
        (href!.startsWith('/?session=') ||
          href!.startsWith('?session=') ||
          (href!.includes('5173') && href!.includes('session=')))

      if (isSessionLink && href) {
        let sessId = ''
        try {
          const parsed = new URL(href, window.location.origin)
          sessId = parsed.searchParams.get('session') || ''
        } catch {
          const match = href.match(/[?&]session=([^&#]+)/)
          if (match) sessId = match[1]
        }

        if (sessId) {
          const standalone =
            typeof window !== 'undefined' &&
            (window.matchMedia('(display-mode: standalone)').matches ||
              window.matchMedia('(display-mode: window-controls-overlay)').matches)
          const jumpHref = `/jump?session=${encodeURIComponent(sessId)}`
          return (
            <a
              href={standalone ? `/?session=${encodeURIComponent(sessId)}` : jumpHref}
              target={standalone ? undefined : '_blank'}
              rel={standalone ? undefined : 'opener'}
              onClick={(e) => {
                e.preventDefault()
                e.stopPropagation()
                if (!standalone) {
                  const popup = window.open(jumpHref, '_blank')
                  if (!popup) window.location.assign(jumpHref)
                  return
                }
                window.dispatchEvent(
                  new CustomEvent('switch-session', { detail: { sessionID: sessId } })
                )
                try {
                  window.history.pushState(null, '', `/?session=${encodeURIComponent(sessId)}`)
                  if (document.activeElement instanceof HTMLElement) {
                    document.activeElement.blur()
                  }
                  window.focus()
                } catch {}
              }}
              className={MD_LINK_CLASS}
              title={tr('点击立即切换至该会话', 'Click to switch to this session', 'Klicken, um zu dieser Sitzung zu wechseln')}
            >
              {children}
            </a>
          )
        }
      }

      // Check if it's a file link (opens FileViewModal floating UI)
      if (onOpenFile) {
        const childText = extractTextFromChildren(children)
        const fileTarget = extractFileTarget(href, childText)
        if (fileTarget) {
          return (
            <a
              href={href || fileTarget}
              onClick={(e) => {
                e.preventDefault()
                e.stopPropagation()
                onOpenFile(fileTarget)
              }}
              className={MD_LINK_CLASS}
              title={tr('点击在浮窗中查看文件', 'Click to view file in floating window', 'Klicken, um Datei im Fenster anzuzeigen')}
            >
              {children}
            </a>
          )
        }
      }

      const externalHttp = isExternalHttpUrl(normalizedHref)
      return (
        <a
          href={normalizedHref || href}
          target={externalHttp ? '_blank' : undefined}
          rel={externalHttp ? 'noopener noreferrer' : undefined}
          onClick={(e) => e.stopPropagation()}
          className={MD_LINK_CLASS}
        >
          {children}
        </a>
      )
    },
  }
}

// Grouped render item for fallback assistant message part pipelines.
export type RenderItem =
  | { type: 'single'; part: MessagePart }
  | { type: 'tool-batch'; tools: ToolPart[] }

// Group consecutive tool parts into collapsible batches when collapseToolBatch is enabled.
export function groupMessageParts(parts: MessagePart[], collapseToolBatch: boolean): RenderItem[] {
  if (!collapseToolBatch) {
    return parts.map((p) => ({ type: 'single', part: p }))
  }

  const items: RenderItem[] = []
  let currentTools: ToolPart[] = []

  const flushTools = () => {
    if (currentTools.length >= 2) {
      items.push({ type: 'tool-batch', tools: currentTools })
    } else {
      currentTools.forEach((t) => items.push({ type: 'single', part: t }))
    }
    currentTools = []
  }

  for (const part of parts) {
    if (part.type === 'tool') {
      currentTools.push(part as ToolPart)
    } else {
      if (currentTools.length > 0) {
        flushTools()
      }
      items.push({ type: 'single', part })
    }
  }

  if (currentTools.length > 0) {
    flushTools()
  }

  return items
}
