import { ShieldAlert, Check, ShieldCheck, X } from 'lucide-react'
import { describePermission, type PendingPermission, type PermissionReply } from '../../utils/permission-requests'

interface PermissionPromptProps {
  pending: readonly PendingPermission[]
  replying: ReadonlySet<string>
  error: string | null
  isZh: boolean
  sessionTitleOf?: (sessionID: string) => string | undefined
  onReply: (requestID: string, reply: PermissionReply) => void
}

/** Floating Allow / Always allow / Deny card for the oldest pending permission request. */
export function PermissionPrompt({ pending, replying, error, isZh, sessionTitleOf, onReply }: PermissionPromptProps) {
  if (pending.length === 0) return null
  const current = pending[0]
  const busy = replying.has(current.id)
  const title = sessionTitleOf?.(current.sessionID)
  const alwaysLabel = current.always.length > 0 ? current.always.join(', ') : ''

  return (
    <div
      role="alertdialog"
      aria-label={isZh ? '权限请求' : 'Permission request'}
      className="fixed bottom-24 right-6 z-[90] w-[420px] max-w-[calc(100vw-2rem)] rounded-xl border border-amber-500/40 bg-[#14151d]/95 shadow-2xl backdrop-blur p-4 text-zinc-100"
    >
      <div className="flex items-center gap-2 text-amber-300 text-sm font-medium">
        <ShieldAlert className="w-4 h-4" />
        <span>{isZh ? 'AI 请求权限' : 'AI requests permission'}</span>
        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-mono">{current.permission}</span>
        {pending.length > 1 && (
          <span className="ml-auto text-[11px] text-zinc-400">
            {isZh ? `还有 ${pending.length - 1} 个等待` : `${pending.length - 1} more waiting`}
          </span>
        )}
      </div>
      {title && <div className="mt-1 text-[11px] text-zinc-500 truncate">{title}</div>}
      <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-black/40 p-2 text-xs font-mono text-zinc-200 select-text">
        {describePermission(current)}
      </pre>
      {error && <div className="mt-2 text-xs text-red-400">{error}</div>}
      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => onReply(current.id, 'once')}
          className="flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
        >
          <Check className="w-3.5 h-3.5" />
          {isZh ? '允许一次' : 'Allow once'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onReply(current.id, 'always')}
          title={alwaysLabel ? `${isZh ? '今后自动允许：' : 'Always allow: '}${alwaysLabel}` : undefined}
          className="flex items-center gap-1 rounded-lg bg-sky-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-600 disabled:opacity-50 cursor-pointer"
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          {isZh ? '始终允许' : 'Always allow'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onReply(current.id, 'reject')}
          className="ml-auto flex items-center gap-1 rounded-lg border border-zinc-600 px-3 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
          {isZh ? '拒绝' : 'Deny'}
        </button>
      </div>
    </div>
  )
}
