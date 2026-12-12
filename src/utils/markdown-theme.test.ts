import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  ICE_BLUE_COLORS,
  DEFAULT_MARKDOWN_THEME,
  MARKDOWN_THEME_PRESETS,
  MARKDOWN_THEME_TOKEN_KEYS,
  normalizeHexColor,
  isValidHexColor,
  normalizeMarkdownThemeConfig,
  isMarkdownTokenModified,
  countCustomMarkdownTokens,
  getEffectiveMarkdownCssVars,
  applyMarkdownThemeToDocument,
} from './markdown-theme'

describe('Markdown Color Theme Utilities (markdown-theme.ts)', () => {
  it('defaults to soft borderless Ice Blue palette with valid 6-digit uppercase hex tokens', () => {
    assert.equal(DEFAULT_MARKDOWN_THEME.enabled, true)
    assert.equal(DEFAULT_MARKDOWN_THEME.darkOnly, true)
    assert.equal(DEFAULT_MARKDOWN_THEME.inlineCodeBorderEnabled, false)
    assert.equal(DEFAULT_MARKDOWN_THEME.presetId, 'ice-blue')
    assert.deepEqual(DEFAULT_MARKDOWN_THEME.colors, ICE_BLUE_COLORS)

    for (const key of MARKDOWN_THEME_TOKEN_KEYS) {
      assert.match(DEFAULT_MARKDOWN_THEME.colors[key], /^#[0-9A-F]{6}$/)
    }

    assert.equal(DEFAULT_MARKDOWN_THEME.colors.heading, '#96B4D4')
    assert.equal(DEFAULT_MARKDOWN_THEME.colors.inlineCodeText, '#C9D2DD')
    assert.equal(DEFAULT_MARKDOWN_THEME.colors.inlineCodeBg, '#20232B')
    assert.equal(DEFAULT_MARKDOWN_THEME.colors.inlineCodeBorder, '#2A2F3A')
    assert.equal(DEFAULT_MARKDOWN_THEME.colors.tableBg, '#161920')
    assert.equal(DEFAULT_MARKDOWN_THEME.colors.tableHeaderBg, '#1A1E27')
    assert.equal(DEFAULT_MARKDOWN_THEME.colors.tableBorder, '#282E3A')
  })

  it('normalizes 3-digit and 6-digit hex inputs and rejects invalid colors cleanly', () => {
    assert.equal(isValidHexColor('#66a6f0'), true)
    assert.equal(isValidHexColor('abc'), true)
    assert.equal(isValidHexColor('#zzz'), false)

    assert.equal(normalizeHexColor('66a6f0', '#000000'), '#66A6F0')
    assert.equal(normalizeHexColor('#abc', '#000000'), '#AABBCC')
    assert.equal(normalizeHexColor('not-a-color', '#9bbde4'), '#9BBDE4')
  })

  it('tracks custom-modified tokens relative to the selected preset', () => {
    const base = normalizeMarkdownThemeConfig()
    assert.equal(countCustomMarkdownTokens(base), 0)
    assert.equal(isMarkdownTokenModified(base, 'heading'), false)

    const modified = normalizeMarkdownThemeConfig({
      presetId: 'ice-blue',
      colors: {
        ...base.colors,
        heading: '#55B8FF',
        inlineCodeBg: '#10141C',
      },
    })
    assert.equal(isMarkdownTokenModified(modified, 'heading'), true)
    assert.equal(isMarkdownTokenModified(modified, 'inlineCodeBg'), true)
    assert.equal(isMarkdownTokenModified(modified, 'body'), false)
    assert.equal(countCustomMarkdownTokens(modified), 2)
  })

  it('switches to neutral unstyled CSS variables when disabled or darkOnly conflicts with light mode', () => {
    const styled = normalizeMarkdownThemeConfig({ enabled: true, darkOnly: true })
    const styledVars = getEffectiveMarkdownCssVars(styled, { themeMode: 'dark' })
    assert.equal(styledVars['--md-heading'], '#96B4D4')
    assert.equal(styledVars['--md-code-bg'], '#20232B')
    assert.equal(styledVars['--md-code-border'], 'transparent')

    const withBorder = normalizeMarkdownThemeConfig({
      enabled: true,
      darkOnly: true,
      inlineCodeBorderEnabled: true,
    })
    assert.equal(
      getEffectiveMarkdownCssVars(withBorder, { themeMode: 'dark' })['--md-code-border'],
      '#2A2F3A'
    )
    assert.equal(isMarkdownTokenModified(withBorder, 'inlineCodeBorder'), true)

    const disabledVars = getEffectiveMarkdownCssVars(
      { ...styled, enabled: false },
      { themeMode: 'dark' }
    )
    assert.equal(disabledVars['--md-code-bg'], 'transparent')
    assert.equal(disabledVars['--md-code-border'], 'transparent')

    const lightModeBlockedVars = getEffectiveMarkdownCssVars(styled, { themeMode: 'light' })
    assert.equal(lightModeBlockedVars['--md-code-bg'], 'transparent')
  })

  it('applies --md-* CSS variables and data-md-styling attribute to documentElement', () => {
    const props: Record<string, string> = {}
    const mockDoc = {
      documentElement: {
        dataset: {} as Record<string, string>,
        style: {
          setProperty: (k: string, v: string) => {
            props[k] = v
          },
        },
      },
    } as unknown as Document

    applyMarkdownThemeToDocument(MARKDOWN_THEME_PRESETS['mint-slate'] && {
      enabled: true,
      darkOnly: true,
      inlineCodeBorderEnabled: false,
      presetId: 'mint-slate',
      colors: MARKDOWN_THEME_PRESETS['mint-slate'].colors,
    }, mockDoc)

    assert.equal(mockDoc.documentElement.dataset.mdStyling, 'on')
    assert.equal(props['--md-heading'], '#7DC3AC')
    assert.equal(props['--md-code-text'], '#BDD3CA')
    assert.equal(props['--md-code-border'], 'transparent')

    applyMarkdownThemeToDocument({ enabled: false }, mockDoc)
    assert.equal(mockDoc.documentElement.dataset.mdStyling, 'off')
    assert.equal(props['--md-code-bg'], 'transparent')
    assert.equal(props['--md-table-bg'], '#15171C')
  })

  it('backfills missing table tokens for legacy saved configs cleanly', () => {
    const legacy = normalizeMarkdownThemeConfig({
      presetId: 'ice-blue',
      colors: {
        heading: '#96B4D4',
      } as any,
    })
    assert.equal(legacy.colors.tableBg, '#161920')
    assert.equal(legacy.colors.tableHeaderBg, '#1A1E27')
    assert.equal(legacy.colors.tableBorder, '#282E3A')
    assert.equal(countCustomMarkdownTokens(legacy), 0)
  })
})
