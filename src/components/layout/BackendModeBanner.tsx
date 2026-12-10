import { AlertTriangle } from 'lucide-react'

interface BackendModeBannerProps {
  switchError: string | null
  isZh: boolean
  onDismissError: () => void
}

/** Transient error-only banner for backend mode switch failures; never renders a persistent bar. */
export function BackendModeBanner({
  switchError,
  isZh,
  onDismissError,
}: BackendModeBannerProps) {
  if (!switchError) return null

  return (
    <div className="shrink-0">
      <div
        role="alert"
        className="bg-red-950/95 border-b border-red-500/60 text-red-100 px-3 py-1.5 text-xs flex items-center gap-2"
      >
        <AlertTriangle className="w-3.5 h-3.5 text-red-300 shrink-0" />
        <span className="truncate">{switchError}</span>
        <button
          type="button"
          onClick={onDismissError}
          className="ml-auto text-[11px] underline text-red-200 hover:text-white cursor-pointer shrink-0"
        >
          {isZh ? '关闭' : 'Dismiss'}
        </button>
      </div>
    </div>
  )
}
