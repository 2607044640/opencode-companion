import React, { useEffect, useMemo, useState } from 'react'
import { Palette, RotateCcw, X, CheckCircle2, Circle } from 'lucide-react'
import { usePreferences } from '../../utils/preferences'
import { useI18n } from '../../utils/i18n'
import { ModalPortal } from '../common/ModalPortal'
import {
  DEFAULT_MARKDOWN_THEME,
  MARKDOWN_THEME_PRESETS,
  MARKDOWN_THEME_TOKEN_META,
  applyMarkdownThemeToDocument,
  countCustomMarkdownTokens,
  getEffectiveMarkdownCssVars,
  getMarkdownThemePreset,
  isMarkdownTokenModified,
  isValidHexColor,
  normalizeHexColor,
  normalizeMarkdownThemeConfig,
  type MarkdownThemeColorKey,
  type MarkdownThemeConfig,
} from '../../utils/markdown-theme'

export interface ColorThemeModalProps {
  isOpen: boolean
  onClose: () => void
}

export const ColorThemeModal: React.FC<ColorThemeModalProps> = ({ isOpen, onClose }) => {
  const { prefs, updatePreferences } = usePreferences()
  const { lang } = useI18n()
  const isZh = lang === 'zh-CN'

  const themeConfig = useMemo(
    () => normalizeMarkdownThemeConfig(prefs.markdownTheme),
    [prefs.markdownTheme]
  )

  const [previewMode, setPreviewMode] = useState<'reading' | 'chat'>('chat')
  const [hexDrafts, setHexDrafts] = useState<Record<string, string>>({})

  const handleClose = () => {
    setHexDrafts({})
    onClose()
  }

  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        setHexDrafts({})
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  if (!isOpen) return null

  const customCount = countCustomMarkdownTokens(themeConfig)
  const effectiveVars = getEffectiveMarkdownCssVars(themeConfig, {
    themeMode: prefs.themeMode === 'light' ? 'light' : 'dark',
  })

  const commitTheme = (next: MarkdownThemeConfig) => {
    const normalized = normalizeMarkdownThemeConfig(next)
    updatePreferences({ markdownTheme: normalized })
    applyMarkdownThemeToDocument(normalized, document, {
      themeMode: prefs.themeMode === 'light' ? 'light' : 'dark',
    })
  }

  const handleToggleEnabled = () => {
    commitTheme({ ...themeConfig, enabled: !themeConfig.enabled })
  }

  const handleToggleDarkOnly = () => {
    commitTheme({ ...themeConfig, darkOnly: !themeConfig.darkOnly })
  }

  const handleSelectPreset = (presetId: string) => {
    const preset = getMarkdownThemePreset(presetId)
    setHexDrafts({})
    commitTheme({
      ...themeConfig,
      presetId: preset.id,
      inlineCodeBorderEnabled: preset.inlineCodeBorderEnabled ?? false,
      colors: { ...preset.colors },
    })
  }

  const handleResetPreset = () => {
    const preset = getMarkdownThemePreset(themeConfig.presetId)
    setHexDrafts({})
    commitTheme({
      ...themeConfig,
      inlineCodeBorderEnabled: preset.inlineCodeBorderEnabled ?? false,
      colors: { ...preset.colors },
    })
  }

  const handleResetAll = () => {
    setHexDrafts({})
    commitTheme({ ...DEFAULT_MARKDOWN_THEME })
  }

  const handleToggleCodeBorder = () => {
    commitTheme({
      ...themeConfig,
      inlineCodeBorderEnabled: !themeConfig.inlineCodeBorderEnabled,
    })
  }

  const handleTokenColorChange = (key: MarkdownThemeColorKey, hex: string) => {
    const preset = getMarkdownThemePreset(themeConfig.presetId)
    const normalized = normalizeHexColor(hex, preset.colors[key])
    setHexDrafts((prev) => {
      const copy = { ...prev }
      delete copy[key]
      return copy
    })
    commitTheme({
      ...themeConfig,
      ...(key === 'inlineCodeBorder' ? { inlineCodeBorderEnabled: true } : {}),
      colors: {
        ...themeConfig.colors,
        [key]: normalized,
      },
    })
  }

  const handleTokenReset = (key: MarkdownThemeColorKey) => {
    const preset = getMarkdownThemePreset(themeConfig.presetId)
    if (key === 'inlineCodeBorder') {
      setHexDrafts((prev) => {
        const copy = { ...prev }
        delete copy[key]
        return copy
      })
      commitTheme({
        ...themeConfig,
        inlineCodeBorderEnabled: preset.inlineCodeBorderEnabled ?? false,
        colors: {
          ...themeConfig.colors,
          inlineCodeBorder: preset.colors.inlineCodeBorder,
        },
      })
      return
    }
    handleTokenColorChange(key, preset.colors[key])
  }

  const handleHexInputChange = (key: MarkdownThemeColorKey, raw: string) => {
    setHexDrafts((prev) => ({ ...prev, [key]: raw }))
    if (isValidHexColor(raw)) {
      const preset = getMarkdownThemePreset(themeConfig.presetId)
      const normalized = normalizeHexColor(raw, preset.colors[key])
      commitTheme({
        ...themeConfig,
        colors: {
          ...themeConfig.colors,
          [key]: normalized,
        },
      })
    }
  }

  const handleHexInputBlur = (key: MarkdownThemeColorKey) => {
    setHexDrafts((prev) => {
      const copy = { ...prev }
      delete copy[key]
      return copy
    })
  }

  const emphasisTokens = MARKDOWN_THEME_TOKEN_META.filter((t) => t.group === 'emphasis')
  const codeAndAccentTokens = MARKDOWN_THEME_TOKEN_META.filter(
    (t) => t.group === 'codeAndAccents'
  )
  const tableTokens = MARKDOWN_THEME_TOKEN_META.filter((t) => t.group === 'table')

  const renderTokenRow = (token: (typeof MARKDOWN_THEME_TOKEN_META)[number]) => {
    const currentValue = themeConfig.colors[token.key]
    const modified = isMarkdownTokenModified(themeConfig, token.key)
    const draftValue = hexDrafts[token.key] ?? currentValue
    const isCodeBorderToken = token.key === 'inlineCodeBorder'
    const borderActive = !isCodeBorderToken || themeConfig.inlineCodeBorderEnabled

    return (
      <div
        key={token.key}
        className="flex items-center justify-between gap-4 rounded-xl border border-[#1f242f] bg-[#13161d] px-4 py-3.5 transition-colors hover:border-[#2a3140]"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-medium text-[#eef3fa]">
              {isZh ? token.labelZh : token.label}
            </span>
            {isCodeBorderToken && !borderActive && (
              <span className="rounded border border-[#252b38] bg-[#181c24] px-1.5 py-0.5 text-[10px] font-medium text-[#8b96a8]">
                {isZh ? '已无边框' : 'Border off'}
              </span>
            )}
            {modified && (
              <span
                className="h-1.5 w-1.5 rounded-full bg-[#3b82f6] shrink-0"
                title={isZh ? '已自定义修改' : 'Customized from preset'}
              />
            )}
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-[#7e8a9c]">
            {isZh ? token.descriptionZh : token.description}
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {isCodeBorderToken && (
            <button
              type="button"
              role="switch"
              aria-checked={borderActive}
              onClick={handleToggleCodeBorder}
              title={isZh ? '开启或关闭行内代码边框（默认关闭，仅保留淡底色）' : 'Toggle inline code border outline'}
              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                borderActive
                  ? 'border-[#5a94e0] bg-[#a3bbd8]'
                  : 'border-[#2f3646] bg-[#1b202a]'
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                  borderActive ? 'translate-x-4.5' : 'translate-x-0.5'
                }`}
              />
            </button>
          )}

          <input
            type="text"
            value={draftValue}
            onChange={(e) => handleHexInputChange(token.key, e.target.value)}
            onBlur={() => handleHexInputBlur(token.key)}
            spellCheck={false}
            maxLength={7}
            disabled={!borderActive}
            aria-label={isZh ? `${token.labelZh}十六进制颜色` : `${token.label} hex`}
            className={`w-[90px] rounded-md border border-[#232936] bg-[#0b0d12] px-2.5 py-1.5 text-center font-mono text-xs outline-none transition-colors focus:border-[#4b83c9] ${
              borderActive ? 'text-[#e6edf5]' : 'text-[#5b6575] opacity-55 cursor-not-allowed'
            }`}
          />

          <label
            className={`relative flex h-7 w-7 items-center justify-center rounded-full border border-[#323a4a] shadow-inner transition-transform ${
              borderActive ? 'cursor-pointer hover:scale-105' : 'opacity-40 cursor-not-allowed'
            }`}
            style={{ backgroundColor: borderActive ? currentValue : 'transparent' }}
            title={isZh ? '点击调色盘微调颜色' : 'Pick color'}
          >
            <input
              type="color"
              value={currentValue}
              disabled={!borderActive}
              onChange={(e) => handleTokenColorChange(token.key, e.target.value)}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
              aria-label={isZh ? `${token.labelZh}取色器` : `${token.label} picker`}
            />
          </label>

          <button
            type="button"
            onClick={() => handleTokenReset(token.key)}
            disabled={!modified}
            title={isZh ? '还原为此预设默认值' : 'Reset token to preset default'}
            className={`flex h-7 w-7 items-center justify-center rounded-md border transition-colors ${
              modified
                ? 'border-[#2b3240] bg-[#191d26] text-[#c7d3e3] hover:border-[#414c61] hover:text-white cursor-pointer'
                : 'border-[#1e232d] bg-[#12151b] text-[#465062] cursor-not-allowed'
            }`}
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    )
  }

  return (
    <ModalPortal>
    <div
      data-floating-modal="true"
      role="dialog"
      aria-modal="true"
      aria-label={isZh ? 'Markdown 配色主题' : 'Color Theme'}
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/70 p-3 sm:p-6 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          handleClose()
        }
      }}
    >
      <div className="flex h-[min(88vh,740px)] w-[min(96vw,1080px)] flex-col overflow-hidden rounded-2xl border border-[#222733] bg-[#0e1015] text-[#e6edf5] shadow-2xl">
        {/* Top Modal Header */}
        <div className="flex items-center justify-between border-b border-[#1d222d] bg-[#11131a] px-5 py-3.5 shrink-0">
          <div className="flex items-center gap-3">
            <Palette className="h-4.5 w-4.5 text-[#5aa0f0]" />
            <h2 className="text-[15px] font-semibold tracking-tight text-[#f0f6fc]">
              {isZh ? '配色主题 · Color Theme' : 'Color Theme'}
            </h2>
            <span className="rounded-full border border-[#22354f] bg-[#132237] px-2.5 py-0.5 text-[11px] font-medium text-[#7eb6f7]">
              {customCount} {isZh ? '项自定义' : 'custom'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleResetAll}
              className="flex items-center gap-1.5 rounded-lg border border-[#262d3a] bg-[#171b23] px-3 py-1.5 text-xs font-medium text-[#cfd9e6] transition-colors hover:border-[#374154] hover:bg-[#1d222c] hover:text-white cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{isZh ? '全部重置' : 'Reset all'}</span>
            </button>
            <button
              type="button"
              onClick={handleClose}
              title={isZh ? '关闭 (Esc)' : 'Close (Esc)'}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#8b96a8] transition-colors hover:bg-[#1c212b] hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Two-Pane Main Content */}
        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[430px_1fr]">
          {/* Left Pane: Live Preview */}
          <div className="flex flex-col border-b lg:border-b-0 lg:border-r border-[#1b202b] bg-[#0b0d12] p-5 overflow-y-auto">
            <div className="mb-3.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-[#e2e9f2]">
                  {isZh ? '实时预览' : 'Live Preview'}
                </span>
                <span className="rounded-full border border-[#213b5c] bg-[#11233a] px-2 py-0.5 text-[10px] font-medium text-[#6eaef5]">
                  Live
                </span>
              </div>

              <div className="flex items-center rounded-lg border border-[#212733] bg-[#12151d] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setPreviewMode('chat')}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                    previewMode === 'chat'
                      ? 'bg-[#1d2330] text-[#f0f6fc]'
                      : 'text-[#7e8a9c] hover:text-[#c7d3e3]'
                  }`}
                >
                  {isZh ? '对话样式' : 'Chat'}
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('reading')}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                    previewMode === 'reading'
                      ? 'bg-[#1d2330] text-[#f0f6fc]'
                      : 'text-[#7e8a9c] hover:text-[#c7d3e3]'
                  }`}
                >
                  {isZh ? '清单卡片' : 'Reading'}
                </button>
              </div>
            </div>

            <div
              style={effectiveVars as React.CSSProperties}
              className="live-md-preview flex-1 rounded-xl border border-[#1b202b] bg-[#0e1118] p-4 space-y-3"
            >
              {previewMode === 'chat' ? (
                <>
                  <div className="rounded-xl border border-[#1d2330] bg-[#12151d] p-4 space-y-2.5">
                    <div
                      className="text-sm font-bold pb-1.5 border-b"
                      style={{
                        color: 'var(--md-heading)',
                        borderColor: themeConfig.enabled
                          ? 'color-mix(in srgb, var(--md-heading) 20%, transparent)'
                          : 'transparent',
                      }}
                    >
                      Summary · Swarm Handoff Check
                    </div>

                    <p className="text-[12.5px] leading-relaxed" style={{ color: 'var(--md-body)' }}>
                      <strong className="font-semibold" style={{ color: 'var(--md-bold)' }}>
                        已确认修复：
                      </strong>{' '}
                      上次报告里用反引号举例写的{' '}
                      <code
                        className="inline-block rounded-md px-1.5 py-0.5 font-mono text-[11px] font-medium"
                        style={{
                          color: 'var(--md-code-text)',
                          backgroundColor: 'var(--md-code-bg)',
                          border: '1px solid var(--md-code-border)',
                        }}
                      >
                        @all
                      </code>{' '}
                      和{' '}
                      <code
                        className="inline-block rounded-md px-1.5 py-0.5 font-mono text-[11px] font-medium"
                        style={{
                          color: 'var(--md-code-text)',
                          backgroundColor: 'var(--md-code-bg)',
                          border: '1px solid var(--md-code-border)',
                        }}
                      >
                        gpt-6.2-sol
                      </code>{' '}
                      现在柔和清晰，不再刺眼。
                    </p>

                    <ol className="ml-4 list-decimal space-y-1 text-[12px]">
                      <li style={{ color: 'var(--md-body)' }}>
                        <span style={{ color: 'var(--md-marker)' }} className="hidden" />
                        <span>
                          Pick a{' '}
                          <strong className="font-semibold" style={{ color: 'var(--md-bold)' }}>
                            preset palette
                          </strong>{' '}
                          or custom{' '}
                          <code
                            className="inline-block rounded px-1.5 py-0.5 font-mono text-[11px]"
                            style={{
                              color: 'var(--md-code-text)',
                              backgroundColor: 'var(--md-code-bg)',
                              border: '1px solid var(--md-code-border)',
                            }}
                          >
                            Hex
                          </code>{' '}
                          token
                        </span>
                      </li>
                      <li style={{ color: 'var(--md-body)' }}>
                        Check{' '}
                        <span
                          className="rounded px-1 py-0.5 font-medium"
                          style={{
                            color: 'var(--md-highlight)',
                            backgroundColor: themeConfig.enabled
                              ? 'color-mix(in srgb, var(--md-heading) 14%, transparent)'
                              : 'transparent',
                          }}
                        >
                          highlight emphasis
                        </span>{' '}
                        and{' '}
                        <a
                          href="#preview-link"
                          onClick={(e) => e.preventDefault()}
                          className="no-underline hover:underline underline-offset-4"
                          style={{ color: 'var(--md-link)' }}
                        >
                          MessageBubble.tsx
                        </a>
                      </li>
                    </ol>

                    <div
                      className="rounded-r-md border-l-2 bg-[#161a24] px-3 py-2 text-[11.5px]"
                      style={{
                        borderLeftColor: 'var(--md-blockquote-border)',
                        color: 'var(--md-body)',
                      }}
                    >
                      Live preview updates main chat, Side Question cards, and Swarm worker panes at 0ms latency.
                    </div>

                    <div
                      className="overflow-hidden rounded-[10px] border text-[11.5px]"
                      style={{
                        backgroundColor: 'var(--md-table-bg)',
                        borderColor: 'var(--md-table-border)',
                        color: 'var(--md-body)',
                      }}
                    >
                      <table className="w-full border-collapse text-left">
                        <thead
                          style={{
                            backgroundColor: 'var(--md-table-header-bg)',
                            borderBottom: '1px solid var(--md-table-border)',
                            color: 'var(--md-bold)',
                          }}
                        >
                          <tr>
                            <th className="px-3 py-2 font-medium opacity-90">
                              {isZh ? '检查项' : 'Check'}
                            </th>
                            <th className="px-3 py-2 font-medium opacity-90">
                              {isZh ? '操作 / 链接' : 'Action'}
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr>
                            <td className="px-3 py-2">
                              {isZh ? '按键提示' : 'Shortcut'}
                            </td>
                            <td className="px-3 py-2">
                              <code
                                className="inline-block rounded px-1.5 py-0.5 font-mono text-[10.5px]"
                                style={{
                                  color: 'var(--md-code-text)',
                                  backgroundColor:
                                    'color-mix(in srgb, var(--md-table-bg) 58%, #343B49)',
                                  border:
                                    '1px solid color-mix(in srgb, var(--md-table-border) 90%, rgba(255,255,255,0.08))',
                                }}
                              >
                                Ctrl + K
                              </code>
                            </td>
                          </tr>
                          <tr
                            style={{
                              borderTop:
                                '1px solid color-mix(in srgb, var(--md-table-border) 72%, transparent)',
                            }}
                          >
                            <td className="px-3 py-2">
                              {isZh ? '快捷启动' : 'Launch'}
                            </td>
                            <td className="px-3 py-2">
                              <a
                                href="#preview-table-link"
                                onClick={(e) => e.preventDefault()}
                                className="no-underline hover:underline underline-offset-4 font-medium"
                                style={{ color: 'var(--md-link)' }}
                              >
                                ▶ {isZh ? 'F6 运行预览' : 'Run F6 Scene'}
                              </a>
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="rounded-xl border border-[#1d2330] bg-[#12151d] p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Circle className="h-3.5 w-3.5 text-[#7e8a9c]" />
                        <span className="text-[13px] font-semibold" style={{ color: 'var(--md-heading)' }}>
                          Release Checklist
                        </span>
                      </div>
                      <span className="rounded border border-[#243958] bg-[#142338] px-1.5 py-0.5 text-[10px] font-mono text-[#7cb2f4]">
                        9
                      </span>
                    </div>

                    <p className="text-[12px] leading-relaxed pl-5" style={{ color: 'var(--md-body)' }}>
                      Ship{' '}
                      <strong className="font-semibold" style={{ color: 'var(--md-bold)' }}>
                        Markdown color themes
                      </strong>{' '}
                      with{' '}
                      <code
                        className="inline-block rounded px-1.5 py-0.5 font-mono text-[11px]"
                        style={{
                          color: 'var(--md-code-text)',
                          backgroundColor: 'var(--md-code-bg)',
                          border: '1px solid var(--md-code-border)',
                        }}
                      >
                        renderMarkdown
                      </code>{' '}
                      and{' '}
                      <code
                        className="inline-block rounded px-1.5 py-0.5 font-mono text-[11px]"
                        style={{
                          color: 'var(--md-code-text)',
                          backgroundColor: 'var(--md-code-bg)',
                          border: '1px solid var(--md-code-border)',
                        }}
                      >
                        css-change
                      </code>{' '}
                      sync.
                    </p>

                    <ul className="ml-9 list-disc space-y-1 text-[12px]">
                      <li style={{ color: 'var(--md-body)' }}>
                        <span>Read </span>
                        <a
                          href="#guide"
                          onClick={(e) => e.preventDefault()}
                          className="no-underline hover:underline underline-offset-4"
                          style={{ color: 'var(--md-link)' }}
                        >
                          theme styling guide
                        </a>
                        <span> before publishing</span>
                      </li>
                    </ul>
                  </div>

                  <div className="rounded-xl border border-[#1d2330] bg-[#12151d] p-4 space-y-1.5">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#3b82f6]" />
                      <span className="text-[13px] font-semibold" style={{ color: 'var(--md-heading)' }}>
                        Completed Milestone
                      </span>
                    </div>
                    <p className="text-[12px] leading-relaxed pl-5" style={{ color: 'var(--md-body)' }}>
                      Verified <strong style={{ color: 'var(--md-bold)' }}>Ice Blue (Soft Sky)</strong> readability for{' '}
                      <code
                        className="inline-block rounded px-1.5 py-0.5 font-mono text-[11px]"
                        style={{
                          color: 'var(--md-code-text)',
                          backgroundColor: 'var(--md-code-bg)',
                          border: '1px solid var(--md-code-border)',
                        }}
                      >
                        @all
                      </code>{' '}
                      and inline badges.
                    </p>
                  </div>
                </>
              )}

              {/* Custom marker preview helper stylesheet scoped to preview card */}
              <style>{`
                .live-md-preview li::marker { color: var(--md-marker) !important; }
              `}</style>
            </div>
          </div>

          {/* Right Pane: Controls */}
          <div className="min-h-0 overflow-y-auto bg-[#0e1015] p-5 space-y-5">
            {/* Section 1: Basic Controls & Presets */}
            <section className="space-y-2.5">
              <h3 className="text-xs font-semibold text-[#d3dce8] tracking-wide">
                {isZh ? '基础控制与快速预设' : 'Basic Controls & Presets'}
              </h3>

              {/* Enable Markdown styling */}
              <div className="flex items-center justify-between gap-4 rounded-xl border border-[#1f242f] bg-[#13161d] px-4 py-3.5">
                <div>
                  <div className="text-[13px] font-medium text-[#eef3fa]">
                    {isZh ? '启用 Markdown 配色样式' : 'Enable Markdown styling'}
                  </div>
                  <p className="mt-1 text-[11px] text-[#7e8a9c]">
                    {isZh
                      ? '关闭后，主对话与侧边栏将使用低对比度纯文本样式渲染。'
                      : 'Turn off to render plain unstyled text across chat messages and side panels.'}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={themeConfig.enabled}
                  onClick={handleToggleEnabled}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                    themeConfig.enabled
                      ? 'border-[#5a94e0] bg-[#a3bbd8]'
                      : 'border-[#2f3646] bg-[#1b202a]'
                  }`}
                >
                  <span
                    className={`inline-block h-4.5 w-4.5 rounded-full bg-white shadow transition-transform ${
                      themeConfig.enabled ? 'translate-x-5.5' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>

              {/* Dark mode only */}
              <div className="flex items-center justify-between gap-4 rounded-xl border border-[#1f242f] bg-[#13161d] px-4 py-3.5">
                <div>
                  <div className="text-[13px] font-medium text-[#eef3fa]">
                    {isZh ? '仅在深色模式下生效' : 'Dark mode only'}
                  </div>
                  <p className="mt-1 text-[11px] text-[#7e8a9c]">
                    {isZh
                      ? '建议开启，避免浅色主题下浅蓝高亮文本对比度不足。'
                      : 'Recommended to avoid low contrast from bright blue text on light themes.'}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={themeConfig.darkOnly}
                  onClick={handleToggleDarkOnly}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                    themeConfig.darkOnly
                      ? 'border-[#5a94e0] bg-[#a3bbd8]'
                      : 'border-[#2f3646] bg-[#1b202a]'
                  }`}
                >
                  <span
                    className={`inline-block h-4.5 w-4.5 rounded-full bg-white shadow transition-transform ${
                      themeConfig.darkOnly ? 'translate-x-5.5' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>

              {/* Quick color preset */}
              <div className="flex items-center justify-between gap-4 rounded-xl border border-[#1f242f] bg-[#13161d] px-4 py-3.5">
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium text-[#eef3fa]">
                    {isZh ? '快速配色预设' : 'Quick color preset'}
                  </div>
                  <p className="mt-1 text-[11px] text-[#7e8a9c]">
                    {isZh
                      ? '一键套用精选色板，随后可在下方逐项微调每个颜色字段。'
                      : 'Apply a curated palette in one click, then fine-tune individual color tokens below.'}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <select
                    value={themeConfig.presetId}
                    onChange={(e) => handleSelectPreset(e.target.value)}
                    aria-label={isZh ? '快速配色预设' : 'Quick color preset'}
                    className="min-w-[190px] rounded-lg border border-[#2a3140] bg-[#0b0d12] px-3 py-1.5 text-xs font-medium text-[#e6edf5] outline-none transition-colors focus:border-[#4b83c9] cursor-pointer"
                  >
                    {Object.values(MARKDOWN_THEME_PRESETS).map((preset) => (
                      <option key={preset.id} value={preset.id}>
                        {isZh ? preset.labelZh : preset.label}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={handleResetPreset}
                    title={isZh ? '重置为当前预设默认色板' : 'Reset current preset colors'}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#262d3a] bg-[#171b23] text-[#c7d3e3] transition-colors hover:border-[#374154] hover:text-white cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </section>

            {/* Section 2: Headings & Text Emphasis */}
            <section className="space-y-2.5">
              <h3 className="text-xs font-semibold text-[#d3dce8] tracking-wide">
                {isZh ? '标题与文本强调' : 'Headings & Text Emphasis'}
              </h3>
              <div className="space-y-2.5">{emphasisTokens.map(renderTokenRow)}</div>
            </section>

            {/* Section 3: Code, Lists & Accents */}
            <section className="space-y-2.5">
              <h3 className="text-xs font-semibold text-[#d3dce8] tracking-wide">
                {isZh ? '代码、列表与点缀色' : 'Code, Lists & Accents'}
              </h3>
              <div className="space-y-2.5">{codeAndAccentTokens.map(renderTokenRow)}</div>
            </section>

            {/* Section 4: Table Surface & Dividers */}
            <section className="space-y-2.5 pb-2">
              <h3 className="text-xs font-semibold text-[#d3dce8] tracking-wide">
                {isZh ? '表格外观与分割线' : 'Table Surface & Dividers'}
              </h3>
              <div className="space-y-2.5">{tableTokens.map(renderTokenRow)}</div>
            </section>
          </div>
        </div>
      </div>
    </div>
    </ModalPortal>
  )
}
