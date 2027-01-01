import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, '..')
const SRC_ROOT = path.join(REPO_ROOT, 'src')

const MAX_NEW_FILE_LINES = 800

/**
 * Pure translation/data dictionary files exempt from the 800-line code-complexity cap.
 */
const LINE_LIMIT_EXEMPT_FILES = new Set<string>([
  'src/utils/i18n.ts',
])

/**
 * Ratchet baseline for legacy files that already exceeded 800 lines when this gate was added.
 * Rules:
 *  - No NEW file may exceed 800 lines.
 *  - Legacy files here may ONLY shrink (never exceed their recorded ceiling).
 *  - When you trim a legacy file below its ceiling, lower its number here (or delete the entry once <= 800).
 */
const LEGACY_LINE_CEILINGS: Readonly<Record<string, number>> = {
  'src/App.tsx': 1758,
  'src/components/chat/ChatTimeline.tsx': 1219,
  'src/components/chat/MessageBubble.tsx': 1719,
  'src/components/chat/PromptInput.tsx': 984,
  'src/components/chat/RightSidePanel.tsx': 1263,
  'src/components/layout/RelayCostAnalyticsModal.tsx': 978,
  'src/components/layout/RelayHubDropdown.tsx': 837,
  'src/components/layout/Sidebar.tsx': 1713,
  'src/components/router/FloatingModelRouter.tsx': 1097,
  'src/components/search/FloatingSearchModal.tsx': 1362,
  'src/hooks/useChatStream.ts': 1538,
  'src/hooks/useGlobalShortcuts.ts': 842,
  'src/hooks/useRightSidePanel.ts': 858,
  'src/hooks/useSessions.ts': 1145,
  'src/hooks/useSideQuestion.ts': 806,
  'src/services/api.ts': 1420,
  'src/services/v2-adapter.ts': 1190,
  'src/utils/worked-summary.ts': 1039,
}

const GUARD_IGNORE_PATTERN = /\/\/\s*@companion-guard-ignore\s+([a-z0-9-]+)\s*:\s*(.+)$/i

function walkSourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...walkSourceFiles(full))
    } else if (
      (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) &&
      !entry.name.endsWith('.test.ts') &&
      !entry.name.endsWith('.test.tsx') &&
      !entry.name.endsWith('.d.ts')
    ) {
      out.push(full)
    }
  }
  return out
}

function toRelPosix(absPath: string): string {
  return path.relative(REPO_ROOT, absPath).replace(/\\/g, '/')
}

function countLines(content: string): number {
  if (!content) return 0
  // Match PowerShell Get-Content / editor line counts cleanly (trailing newline does not add a phantom line)
  const normalized = content.replace(/\r\n/g, '\n')
  return normalized.endsWith('\n')
    ? normalized.slice(0, -1).split('\n').length
    : normalized.split('\n').length
}

function hasValidGuardIgnore(lines: string[], lineIdx: number, ruleId: string): boolean {
  const candidates = [lines[lineIdx] || '', lineIdx > 0 ? lines[lineIdx - 1] || '' : '']
  for (const line of candidates) {
    const match = line.match(GUARD_IGNORE_PATTERN)
    if (match && match[1].toLowerCase() === ruleId.toLowerCase() && match[2].trim().length >= 4) {
      return true
    }
  }
  return false
}

describe('Companion architecture guardrails (anti-rot & SSOT enforcement)', () => {
  const sourceFiles = walkSourceFiles(SRC_ROOT)

  it('enforces 800-line ceiling on new files and never-grow ratchet on legacy mega-files', () => {
    const violations: string[] = []

    for (const absPath of sourceFiles) {
      const rel = toRelPosix(absPath)
      if (LINE_LIMIT_EXEMPT_FILES.has(rel)) continue

      const content = fs.readFileSync(absPath, 'utf8')
      const lines = countLines(content)
      const legacyCeiling = LEGACY_LINE_CEILINGS[rel]

      if (legacyCeiling !== undefined) {
        if (lines > legacyCeiling) {
          violations.push(
            `${rel}: ${lines} lines exceeds legacy ratchet ceiling (${legacyCeiling}). Extract new logic into a flat sibling hook/component/util instead of growing this mega-file.`
          )
        }
      } else if (lines > MAX_NEW_FILE_LINES) {
        violations.push(
          `${rel}: ${lines} lines exceeds ${MAX_NEW_FILE_LINES}-line limit. Split cohesive responsibilities into flat domain-named sibling modules.`
        )
      }
    }

    assert.deepEqual(violations, [], `File-length guardrail failed:\n${violations.join('\n')}`)
  })

  it('prevents diverging <pasted_content> / <quote_content> parsers outside their SSOT owners', () => {
    const allowedOwners = new Set<string>([
      'src/utils/pasted-snippets.ts',
      'src/utils/quote.ts',
      'src/utils/prompt-attachments.ts',
    ])
    const violations: string[] = []
    const forbiddenTagLiteral = /<\/?(?:pasted_content|quote_content)\b/i

    for (const absPath of sourceFiles) {
      const rel = toRelPosix(absPath)
      if (allowedOwners.has(rel)) continue

      const lines = fs.readFileSync(absPath, 'utf8').replace(/\r\n/g, '\n').split('\n')
      lines.forEach((line, idx) => {
        if (forbiddenTagLiteral.test(line) && !hasValidGuardIgnore(lines, idx, 'ssot-prompt-tags')) {
          violations.push(
            `${rel}:${idx + 1}: direct <pasted_content>/<quote_content> handling outside SSOT (use src/utils/prompt-attachments.ts, pasted-snippets.ts, or quote.ts)`
          )
        }
      })
    }

    assert.deepEqual(violations, [], `Prompt-tag SSOT guardrail failed:\n${violations.join('\n')}`)
  })

  it('blocks raw daemon HTTP fetch(:5001) outside src/services/api.ts and src/services/sse.ts', () => {
    const allowedOwners = new Set<string>([
      'src/services/api.ts',
      'src/services/daemon-transport.ts',
      'src/services/sse.ts',
    ])
    const violations: string[] = []
    const directDaemonFetch = /\bfetch\s*\(\s*['"`][^'"`]*(?:127\.0\.0\.1:5001|localhost:5001|\/session\/)/

    for (const absPath of sourceFiles) {
      const rel = toRelPosix(absPath)
      if (allowedOwners.has(rel)) continue

      const lines = fs.readFileSync(absPath, 'utf8').replace(/\r\n/g, '\n').split('\n')
      lines.forEach((line, idx) => {
        if (directDaemonFetch.test(line) && !hasValidGuardIgnore(lines, idx, 'ssot-daemon-fetch')) {
          violations.push(
            `${rel}:${idx + 1}: direct daemon fetch bypasses src/services/api.ts normalization boundary`
          )
        }
      })
    }

    assert.deepEqual(violations, [], `Daemon fetch SSOT guardrail failed:\n${violations.join('\n')}`)
  })

  it('prevents raw setSessions prepends in useSessions.ts that bypass session-workspace dedupe helpers', () => {
    const target = path.join(SRC_ROOT, 'hooks', 'useSessions.ts')
    const lines = fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n').split('\n')
    const violations: string[] = []
    const rawPrepend = /setSessions\s*\(\s*\([^)]*\)\s*=>\s*\[/

    lines.forEach((line, idx) => {
      if (rawPrepend.test(line) && !hasValidGuardIgnore(lines, idx, 'ssot-session-write')) {
        violations.push(
          `src/hooks/useSessions.ts:${idx + 1}: raw setSessions array prepend bypasses session-workspace dedupe helpers (use upsertSessionFront / applySessionUpdate / patchSessionInList)`
        )
      }
    })

    assert.deepEqual(violations, [], `Session SSOT guardrail failed:\n${violations.join('\n')}`)
  })

  it('locks serve.mjs and vite.config.ts strictly to loopback 127.0.0.1 (never 0.0.0.0)', () => {
    const targets = ['serve.mjs', 'vite.config.ts']
    const violations: string[] = []

    for (const rel of targets) {
      const content = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8')
      if (!content.includes('127.0.0.1')) {
        violations.push(`${rel}: missing explicit 127.0.0.1 loopback bind`)
      }
      if (/['"`]0\.0\.0\.0['"`]/.test(content)) {
        violations.push(`${rel}: forbidden 0.0.0.0 bind detected (zero-auth daemon RCE risk)`)
      }
    }

    assert.deepEqual(violations, [], `Loopback security guardrail failed:\n${violations.join('\n')}`)
  })

  it('prevents src/utils/ from reverse-importing src/components/ or src/hooks/ (ratcheting 3 legacy sites)', () => {
    const legacyReverseImports = new Set<string>([
      'src/utils/client-side-diffs.ts',
      'src/utils/export-markdown.ts',
      'src/utils/side-question-helpers.ts',
    ])
    const violations: string[] = []
    const reverseImportPattern = /\bfrom\s+['"][^'"]*(?:components|hooks)\//

    for (const absPath of sourceFiles) {
      const rel = toRelPosix(absPath)
      if (!rel.startsWith('src/utils/') || legacyReverseImports.has(rel)) continue

      const lines = fs.readFileSync(absPath, 'utf8').replace(/\r\n/g, '\n').split('\n')
      lines.forEach((line, idx) => {
        if (reverseImportPattern.test(line) && !hasValidGuardIgnore(lines, idx, 'layer-utils-import')) {
          violations.push(
            `${rel}:${idx + 1}: src/utils/ must not reverse-import src/components/ or src/hooks/ (move shared types to src/types/ or pure helpers to src/utils/)`
          )
        }
      })
    }

    assert.deepEqual(violations, [], `Layer dependency guardrail failed:\n${violations.join('\n')}`)
  })

  it('requires new full-screen fixed inset-0 modals to portal via createPortal or ModalPortal (ratcheting legacy modals)', () => {
    const legacyUnportaledModals = new Set<string>([
      'src/components/chat/ConfirmUndoModal.tsx',
      'src/components/chat/NewProjectModal.tsx',
      'src/components/chat/ProjectSettingsModal.tsx',
      'src/components/chat/QueuedMessagesList.tsx',
      'src/components/chat/SubagentTopologyInspector.tsx',
      'src/components/common/CountdownConfirmDialog.tsx',
      'src/components/diff/DiffSidebarDrawer.tsx',
      'src/components/layout/BackendModePicker.tsx',
      'src/components/layout/RelayCostAnalyticsModal.tsx',
      'src/components/map/FloatingMapModal.tsx',
      'src/components/map/canvas/BlueprintActionMenu.tsx',
      'src/components/models/ManageModelsModal.tsx',
      'src/components/router/FloatingModelRouter.tsx',
      'src/components/search/FloatingSearchModal.tsx',
      'src/components/settings/ColorThemeModal.tsx',
      'src/components/settings/SettingsModal.tsx',
      'src/components/swarm/SwarmDrawerModal.tsx',
      'src/components/swarm/SwarmOverviewTab.tsx',
      'src/components/swarm/SwarmSidePanelView.tsx',
      'src/components/tasks/BackgroundTasksModal.tsx',
      'src/components/tasks/ScheduledTasksModal.tsx',
    ])
    const violations: string[] = []

    for (const absPath of sourceFiles) {
      const rel = toRelPosix(absPath)
      if (!rel.startsWith('src/components/') || !rel.endsWith('.tsx')) continue
      if (legacyUnportaledModals.has(rel)) continue

      const content = fs.readFileSync(absPath, 'utf8')
      if (!/\bfixed\s+inset-0\b/.test(content)) continue
      if (/\b(?:createPortal|ModalPortal)\b/.test(content)) continue
      if (/@companion-guard-ignore\s+fixed-modal-portal\s*:\s*.{4,}/i.test(content)) continue

      violations.push(
        `${rel}: full-screen "fixed inset-0" modal must render through ModalPortal or createPortal(..., document.body) so backdrop-blur/opacity ancestors never trap or dim it`
      )
    }

    assert.deepEqual(violations, [], `Fixed-modal portal guardrail failed:\n${violations.join('\n')}`)
  })
})
