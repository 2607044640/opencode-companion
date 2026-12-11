import React from 'react'
import {
  TRUST_SLIDER_MAX_MINUTES,
  TRUST_SLIDER_MIN_MINUTES,
  formatTrustDurationLabel,
  sliderValueToTrustMinutes,
  trustMinutesToSliderValue,
} from '../../utils/permission-trust'
import { TRUST_PRESET_MINUTES } from './settings-catalog'

export interface ToggleSwitchProps {
  checked: boolean
  onChange: () => void
  ariaLabel?: string
}

export const ToggleSwitch: React.FC<ToggleSwitchProps> = ({ checked, onChange, ariaLabel }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    onClick={onChange}
    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
      checked ? 'bg-blue-600' : 'bg-zinc-700'
    }`}
  >
    <span
      className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
        checked ? 'translate-x-6' : 'translate-x-1'
      }`}
    />
  </button>
)

export interface TrustDurationCardProps {
  minutes: number
  onChangeMinutes: (next: number) => void
  isZh: boolean
  tr: (zh: string, en: string, de?: string) => string
  badge?: React.ReactNode
}

export const TrustDurationCard: React.FC<TrustDurationCardProps> = ({
  minutes,
  onChangeMinutes,
  isZh,
  tr,
  badge,
}) => {
  const sliderVal = trustMinutesToSliderValue(minutes)
  return (
    <div className="p-3.5 rounded-xl border border-[#21242b] bg-[#151820] hover:border-zinc-700 transition-colors space-y-3">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-medium text-zinc-200">
              {tr('临时信任持续时间', 'Temporary Trust Duration', 'Temporäre Vertrauensdauer')}
            </span>
            {badge}
          </div>
          <div className="text-[11px] text-zinc-500 mt-0.5 leading-relaxed">
            {tr(
              '在左侧中转站浮窗勾选「此对话信任」后，自动点击“允许一次”的有效时长（默认 1 小时；最右端为 ∞ 无限直到切厂家或手动取消）。',
              'Duration for auto-approving once when "Trust This Chat" is enabled in Relay Hub (default 1h; slide to max end for ∞ until vendor switches or unchecked).'
            )}
          </div>
        </div>
        <span className="shrink-0 px-2.5 py-1 rounded-lg bg-[#1b1e27] border border-[#272b36] text-xs font-mono text-sky-300 whitespace-nowrap">
          {tr(
            formatTrustDurationLabel(minutes, true),
            formatTrustDurationLabel(minutes, false)
          )}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {TRUST_PRESET_MINUTES.map((preset) => {
          const active = minutes === preset
          return (
            <button
              key={preset}
              type="button"
              onClick={() => onChangeMinutes(preset)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-mono transition-all cursor-pointer border whitespace-nowrap ${
                active
                  ? 'bg-sky-500/20 text-sky-300 border-sky-500/50 shadow-xs'
                  : 'bg-[#1b1e27] text-zinc-400 border-[#272b36] hover:text-zinc-200 hover:border-zinc-600'
              }`}
            >
              {formatTrustDurationLabel(preset, isZh)}
            </button>
          )
        })}
      </div>

      <div className="flex items-center gap-3">
        <span className="text-[10px] font-mono text-zinc-500 shrink-0">5m</span>
        <input
          type="range"
          aria-label={tr('临时信任持续时间', 'Temporary Trust Duration')}
          min={TRUST_SLIDER_MIN_MINUTES}
          max={TRUST_SLIDER_MAX_MINUTES}
          step={5}
          value={sliderVal}
          onChange={(e) => onChangeMinutes(sliderValueToTrustMinutes(Number(e.target.value)))}
          className="flex-1 accent-sky-500 cursor-pointer"
        />
        <span className="text-[11px] font-mono text-sky-400 shrink-0">∞</span>
      </div>
    </div>
  )
}
