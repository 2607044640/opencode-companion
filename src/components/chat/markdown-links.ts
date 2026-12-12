import { defaultUrlTransform } from 'react-markdown'

const DANGEROUS_URL_SCHEME_RE = /^(javascript|vbscript|data):/i
const CUSTOM_PROTOCOL_RE = /^([a-zA-Z][a-zA-Z0-9+.-]*):/
const WINDOWS_DRIVE_PATH_RE = /^[a-zA-Z]:[/\\]/
const FILE_EXTENSION_RE =
  /\.(md|ts|tsx|js|jsx|json|cs|gd|tscn|tres|py|rs|go|txt|yaml|yml|toml|css|html|sh|c|h|cpp|hpp|sql|env)$/i

/**
 * Strips ASCII control/whitespace characters before inspecting a URL scheme
 * so obfuscated payloads like "java\tscript:" cannot bypass the blocklist.
 */
function stripSchemeWhitespace(value: string): string {
  return value.replace(/[\u0000-\u0020\u007f]+/g, '')
}

/**
 * Allows standard web, local file, and desktop app protocols (e.g. godot://,
 * obsidian://, vscode://, sidecar://, opencode://) while blocking script/data schemes.
 */
export function markdownUrlTransform(url: string): string {
  const trimmed = String(url || '').trim()
  if (!trimmed) return ''

  const compact = stripSchemeWhitespace(trimmed)
  if (DANGEROUS_URL_SCHEME_RE.test(compact)) {
    return ''
  }

  if (
    trimmed.startsWith('/') ||
    trimmed.startsWith('./') ||
    trimmed.startsWith('../') ||
    trimmed.startsWith('#') ||
    trimmed.startsWith('?')
  ) {
    return trimmed
  }

  if (CUSTOM_PROTOCOL_RE.test(compact)) {
    return trimmed
  }

  return defaultUrlTransform(trimmed)
}

export function isExternalHttpUrl(href?: string): boolean {
  const trimmed = String(href || '').trim()
  return /^https?:\/\//i.test(trimmed)
}

function stripFileLineAnchor(value: string): string {
  return value
    .replace(/#L\d+(?:-L?\d+)?$/i, '')
    .replace(/:\d+(?::\d+)?$/, '')
    .replace(/\(\d+(?:,\s*\d+)?\)$/, '')
}

/**
 * Resolves local file paths or file:// URLs for the floating FileViewModal.
 * Non-file URI schemes (http/https, godot://, obsidian://, vscode://, mailto:, etc.)
 * are intentionally ignored so external/app links execute natively.
 */
export function extractFileTarget(href?: string, text?: string): string | null {
  const candidate = (href || '').trim()
  const compactCandidate = stripSchemeWhitespace(candidate)
  const schemeMatch = compactCandidate.match(CUSTOM_PROTOCOL_RE)
  const isWindowsDrive = WINDOWS_DRIVE_PATH_RE.test(candidate)
  const isFileScheme = /^file:/i.test(compactCandidate)
  const hasNonFileScheme = Boolean(schemeMatch) && !isWindowsDrive && !isFileScheme

  if (candidate && !hasNonFileScheme) {
    const clean = candidate.replace(/^file:\/\/\/?/i, '')
    const cleanNoAnchor = stripFileLineAnchor(clean)
    if (FILE_EXTENSION_RE.test(cleanNoAnchor)) {
      return clean
    }
    if (/[/\\][a-zA-Z0-9_\-.]+\.[a-zA-Z0-9]+$/i.test(cleanNoAnchor)) {
      return clean
    }
  }

  if (text && (!candidate || !hasNonFileScheme)) {
    const cleanText = text.trim().replace(/^[`'"]+|[`'"]+$/g, '')
    const cleanTextNoAnchor = stripFileLineAnchor(cleanText)
    if (FILE_EXTENSION_RE.test(cleanTextNoAnchor)) {
      return cleanText
    }
  }

  return null
}
