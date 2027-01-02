import { AlertTriangle, CheckCircle2, Loader2, Monitor, Shield, Zap } from 'lucide-react'
import type { BackendMode } from '../../utils/backend-mode'
import { ModalPortal } from '../common/ModalPortal'

interface BackendModePickerProps {
  isOpen: boolean
  serverMode: BackendMode
  switching: boolean
  pickingTarget: BackendMode | null
  error: string | null
  isZh: boolean
  onPickMode: (mode: BackendMode) => void
  onDismissError: () => void
}

export function BackendModePicker({
  isOpen,
  serverMode,
  switching,
  pickingTarget,
  error,
  isZh,
  onPickMode,
  onDismissError,
}: BackendModePickerProps) {
  if (!isOpen) return null

  return (
    <ModalPortal>
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isZh ? '选择 OpenCode 运行版本' : 'Choose OpenCode Runtime Mode'}
      data-floating-modal="true"
      data-testid="backend-mode-picker"
      className="fixed inset-0 z-[120] flex items-center justify-center bg-[#090b10]/90 backdrop-blur-md p-4"
    >
      <div className="w-full max-w-2xl rounded-2xl border border-[#262b36] bg-[#12151d] p-6 shadow-2xl text-zinc-100">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/15 border border-sky-400/30">
            <Zap className="h-5 w-5 text-sky-400" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-white">
              {isZh ? '选择本次 OpenCode 运行版本' : 'Choose OpenCode Runtime Mode'}
            </h1>
            <p className="text-xs text-zinc-400 mt-0.5">
              {isZh
                ? '同一套项目文件与模型配置；两套后端互斥运行，进入后随时可在左侧栏切换（刷新当前窗口不重问）'
                : 'Shared project files & model routing; backends run mutually exclusively and can be switched anytime'}
            </p>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 flex items-center gap-2 rounded-lg border border-red-500/50 bg-red-950/60 px-3 py-2 text-xs text-red-200"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
            <span className="truncate">{error}</span>
            <button
              type="button"
              onClick={onDismissError}
              className="ml-auto text-[11px] underline text-red-200 hover:text-white cursor-pointer shrink-0"
            >
              {isZh ? '关闭' : 'Dismiss'}
            </button>
          </div>
        )}

        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* Card 1: Linux Sandbox */}
          <button
            type="button"
            disabled={switching}
            onClick={() => onPickMode('linux')}
            data-testid="pick-linux-mode"
            className="group relative flex flex-col items-start text-left rounded-xl border border-sky-500/40 bg-[#151b26] p-4 hover:border-sky-400 hover:bg-[#192231] transition-all cursor-pointer disabled:opacity-60 disabled:cursor-wait"
          >
            <div className="flex w-full items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/20 text-sky-300">
                  {switching && pickingTarget === 'linux' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Shield className="h-4 w-4" />
                  )}
                </span>
                <div>
                  <div className="text-sm font-semibold text-white">
                    {isZh ? 'Linux 沙箱版' : 'Linux Sandbox'}
                  </div>
                  <div className="text-[11px] text-sky-300 font-mono">127.0.0.1:5001</div>
                </div>
              </div>
              <span className="rounded-full bg-sky-500/20 border border-sky-400/40 px-2 py-0.5 text-[10px] font-medium text-sky-200">
                {isZh ? '日常推荐' : 'Recommended'}
              </span>
            </div>

            <ul className="mt-3 space-y-1.5 text-xs text-zinc-300">
              <li className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                <span>{isZh ? 'WSL2 内核防火墙 + 挂载隔离，守住宿主机安全' : 'WSL2 firewall & mount isolation'}</span>
              </li>
              <li className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                <span>{isZh ? '三档权限保护，陌生命令弹窗等你放行' : '3-tier command approval'}</span>
              </li>
            </ul>

            <div className="mt-4 flex w-full items-center justify-between border-t border-white/10 pt-2.5 text-[11px]">
              <span className="text-zinc-400">
                {serverMode === 'linux'
                  ? isZh
                    ? '当前待命中 · 点即秒进'
                    : 'Ready · instant enter'
                  : isZh
                    ? '将自动关闭 Windows 后端并唤醒沙箱'
                    : 'Stops Windows & starts sandbox'}
              </span>
              <span className="font-medium text-sky-300 group-hover:translate-x-0.5 transition-transform">
                {switching && pickingTarget === 'linux'
                  ? isZh
                    ? '启动中...'
                    : 'Starting...'
                  : isZh
                    ? '进入 →'
                    : 'Enter →'}
              </span>
            </div>
          </button>

          {/* Card 2: Windows Native */}
          <button
            type="button"
            disabled={switching}
            onClick={() => onPickMode('windows')}
            data-testid="pick-windows-mode"
            className="group relative flex flex-col items-start text-left rounded-xl border border-blue-600/50 bg-[#10182b] p-4 hover:border-blue-400 hover:bg-[#14203b] transition-all cursor-pointer disabled:opacity-60 disabled:cursor-wait"
          >
            <div className="flex w-full items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-700/60 text-blue-200">
                  {switching && pickingTarget === 'windows' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Monitor className="h-4 w-4" />
                  )}
                </span>
                <div>
                  <div className="text-sm font-semibold text-white">
                    {isZh ? 'Windows 原生版' : 'Windows Native'}
                  </div>
                  <div className="text-[11px] text-blue-300 font-mono">127.0.0.1:5002</div>
                </div>
              </div>
              <span className="rounded-full bg-blue-700/70 border border-blue-400/50 px-2 py-0.5 text-[10px] font-medium text-blue-100">
                {isZh ? '深蓝标识' : 'Deep Blue'}
              </span>
            </div>

            <ul className="mt-3 space-y-1.5 text-xs text-zinc-300">
              <li className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-blue-400 shrink-0" />
                <span>{isZh ? '直跑 PowerShell / Godot / 宿主机边缘工具' : 'Native PowerShell & host tools'}</span>
              </li>
              <li className="flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                <span>{isZh ? '会暂时关闭 :5001 沙箱（普通 OpenCode 将无法连接），切回即恢复' : 'Stops :5001 Linux sandbox (ordinary OpenCode pauses until switched back)'}</span>
              </li>
            </ul>

            <div className="mt-4 flex w-full items-center justify-between border-t border-white/10 pt-2.5 text-[11px]">
              <span className="text-blue-200/80">
                {serverMode === 'windows'
                  ? isZh
                    ? '当前已在后台运行 · 点即进入'
                    : 'Running · enter now'
                  : isZh
                    ? '将自动停掉 Linux 沙箱并按需拉起'
                    : 'Stops Linux & starts on demand'}
              </span>
              <span className="font-medium text-blue-300 group-hover:translate-x-0.5 transition-transform">
                {switching && pickingTarget === 'windows'
                  ? isZh
                    ? '切换中...'
                    : 'Switching...'
                  : isZh
                    ? '进入 →'
                    : 'Enter →'}
              </span>
            </div>
          </button>
        </div>

        <div className="mt-4 rounded-lg bg-[#0d1016] border border-[#202632] px-3 py-2 text-[11px] text-zinc-400 leading-relaxed">
          {isZh
            ? '提示：两套后端共用同一个历史库所以互斥运行——切到 Windows 版会暂停 Linux :5001（普通 OpenCode 会暂连不上，切回 Linux 版立刻恢复）；电脑重启后 Windows 后端不会自启。'
            : 'Tip: Backends share one history DB and run mutually exclusively — Windows mode pauses :5001 (ordinary OpenCode stays offline until you switch back to Linux), and Windows mode never auto-starts on reboot.'}
        </div>
      </div>
    </div>
    </ModalPortal>
  )
}
