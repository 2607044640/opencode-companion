import { Sparkles, AlertTriangle, AlertCircle, Loader2 } from 'lucide-react'
import type { EmptyAssistantChrome } from '../../utils/session-run-state'
import { useI18n } from '../../utils/i18n'

// Props for empty/loading/thinking/interrupted assistant placeholder cards.
export interface AssistantEmptyStateCardProps {
  emptyChrome: EmptyAssistantChrome | null
  showTerminalError: boolean
}

// Render empty-shell assistant status cards (confirming, loading, thinking, or exhausted interruption).
export function AssistantEmptyStateCard({
  emptyChrome,
  showTerminalError,
}: AssistantEmptyStateCardProps) {
  const { tr } = useI18n()

  if (emptyChrome === 'confirming' || emptyChrome === 'loading') {
    return (
      <div className="py-2.5 px-3.5 rounded-lg bg-zinc-900/60 border border-zinc-800 flex items-center gap-3.5 shadow-sm">
        <div className="relative flex items-center justify-center w-8 h-8 rounded-lg bg-zinc-800 border border-zinc-700/60 shrink-0 text-zinc-300 shadow-inner">
          <Loader2 className="w-4 h-4 text-zinc-400 animate-spin" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-zinc-200">
              {emptyChrome === 'confirming'
                ? tr('正在确认状态…', 'Checking status…', 'Status wird geprüft…')
                : tr('加载中…', 'Loading…', 'Wird geladen…')}
            </span>
            <span className="flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 animate-bounce" style={{ animationDelay: '0ms' }} />
              <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 animate-bounce" style={{ animationDelay: '150ms' }} />
              <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 animate-bounce" style={{ animationDelay: '300ms' }} />
            </span>
          </div>
          <p className="text-xs text-zinc-400 mt-0.5">
            {tr(
              '正在同步后端执行状态与对话记录…',
              'Syncing execution status and conversation history…',
              'Synchronisiert Status und Verlauf…'
            )}
          </p>
        </div>
      </div>
    )
  }

  if (emptyChrome === 'thinking') {
    return (
      <div className="py-2.5 px-3.5 rounded-lg bg-sky-950/25 border border-sky-800/40 flex items-center gap-3.5 shadow-sm">
        <div className="relative flex items-center justify-center w-8 h-8 rounded-lg bg-sky-900/40 border border-sky-700/50 shrink-0 text-sky-300 shadow-inner">
          <Sparkles className="w-4 h-4 text-sky-300 animate-pulse" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-zinc-100">
              {tr('正在思考与生成回复…', 'Thinking & Generating Response…', 'Denkt nach und generiert Antwort…')}
            </span>
            <span className="flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-bounce" style={{ animationDelay: '0ms' }} />
              <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-bounce" style={{ animationDelay: '150ms' }} />
              <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-bounce" style={{ animationDelay: '300ms' }} />
            </span>
          </div>
          <p className="text-xs text-zinc-400 mt-0.5">
            {tr('模型正在分析上下文并规划执行方案…', 'Analyzing context and planning execution…', 'Analysiert Kontext und plant…')}
          </p>
        </div>
      </div>
    )
  }

  if (emptyChrome === 'interrupted' && showTerminalError) {
    return (
      <div className="flex items-start gap-3 py-3.5 px-4 rounded-lg bg-zinc-900/70 border border-zinc-700/60 text-zinc-200 text-xs">
        <AlertCircle className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
        <div className="flex-1 space-y-1">
          <div className="font-semibold text-zinc-200">
            {tr('未收到模型响应 (自动重试已达上限)', 'No response received (Auto-retry limit reached)', 'Keine Antwort erhalten (Auto-Wiederholungslimit erreicht)')}
          </div>
          <p className="text-zinc-400 text-[11px] leading-relaxed">
            {tr(
              '该轮次在输出内容前连续多次中断且已达到最大自动重试次数 (5次)。',
              'This turn was interrupted before producing content and reached the maximum automatic retry limit (5 attempts).',
              'Diese Runde wurde vor der Ausgabe abgebrochen und hat das Wiederholungslimit (5) erreicht.'
            )}
          </p>
        </div>
      </div>
    )
  }

  return null
}

// Props for rendering a terminal assistant relay error callout.
export interface AssistantErrorCalloutProps {
  errorMessage: string
}

// Render the terminal relay error card after automatic recovery attempts are exhausted.
export function AssistantErrorCallout({ errorMessage }: AssistantErrorCalloutProps) {
  const { tr } = useI18n()

  return (
    <div className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 p-3.5 text-red-300 text-xs sm:text-sm font-mono flex items-start gap-3 shadow-inner">
      <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
      <div className="flex-1 space-y-1.5">
        <div className="font-semibold text-red-400 flex items-center justify-between">
          <span>{tr('中转服务连接错误 (已停止自动重试)', 'Relay Response Error (Auto-Retry Stopped)', 'Relay-Antwortfehler (Auto-Retry gestoppt)')}</span>
        </div>
        <div className="text-zinc-300 break-words whitespace-pre-wrap font-sans text-xs select-text leading-relaxed">
          {errorMessage}
        </div>
      </div>
    </div>
  )
}
