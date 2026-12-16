import { Loader2, Monitor, Shield } from 'lucide-react'
import type { BackendMode } from '../../utils/backend-mode'

interface BackendModeToggleProps {
  mode: BackendMode
  switching: boolean
  isZh: boolean
  onSelectMode: (target: BackendMode) => void
}

export function BackendModeToggle({
  mode,
  switching,
  isZh,
  onSelectMode,
}: BackendModeToggleProps) {
  return (
    <div
      className="flex items-center gap-1 rounded-lg bg-[#0d1016] border border-[#232833] p-0.5 text-[11px]"
      role="group"
      aria-label={isZh ? 'OpenCode 运行模式' : 'OpenCode Runtime Mode'}
    >
      <button
        type="button"
        disabled={switching || mode === 'linux'}
        onClick={() => onSelectMode('linux')}
        title={isZh ? 'Linux 沙箱 (:5001) — 默认安全隔离' : 'Linux Sandbox (:5001) — Default isolated'}
        className={`flex-1 inline-flex items-center justify-center gap-1 rounded-md px-2 py-1 font-medium transition-colors cursor-pointer disabled:cursor-default ${
          mode === 'linux'
            ? 'bg-sky-900/60 text-sky-200 border border-sky-500/40'
            : 'text-[#8b949e] hover:text-[#f0f6fc] hover:bg-[#191d26]'
        }`}
      >
        {switching && mode !== 'linux' ? (
          <Loader2 className="w-3 h-3 animate-spin" />
        ) : (
          <Shield className="w-3 h-3" />
        )}
        <span>{isZh ? 'Linux 沙箱' : 'Linux'}</span>
      </button>
      <button
        type="button"
        disabled={switching || mode === 'windows'}
        onClick={() => onSelectMode('windows')}
        title={isZh ? 'Windows 原生 (:5002) — 会暂停 :5001（普通 OpenCode 暂不可用），切回即恢复' : 'Windows Native (:5002) — Pauses :5001 until switched back'}
        className={`flex-1 inline-flex items-center justify-center gap-1 rounded-md px-2 py-1 font-medium transition-colors cursor-pointer disabled:cursor-default ${
          mode === 'windows'
            ? 'bg-blue-700 text-white border border-blue-400/60 shadow-sm'
            : 'text-[#8b949e] hover:text-blue-200 hover:bg-[#191d26]'
        }`}
      >
        {switching && mode !== 'windows' ? (
          <Loader2 className="w-3 h-3 animate-spin" />
        ) : (
          <Monitor className="w-3 h-3" />
        )}
        <span>{isZh ? 'Win 原生' : 'Windows'}</span>
      </button>
    </div>
  )
}
