import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'

export const CANONICAL_WINDOWS_WORKSPACES = Object.freeze({
  apispace: 'C:/APISpace',
  obsidiannote: 'C:/ObsidianNote',
  obsidiandev: 'C:/ObsidianDev',
  aispace: 'C:/Godot/AISpace',
})

const WORKSPACE_ALIASES = Object.freeze({
  apispace: 'apispace',
  '/home/developer/projects/apispace': 'apispace',
  '/workspace/projects/apispace': 'apispace',
  'c:/apispace': 'apispace',
  obsidiannote: 'obsidiannote',
  '/home/developer/projects/obsidiannote': 'obsidiannote',
  '/workspace/projects/obsidiannote': 'obsidiannote',
  'c:/obsidiannote': 'obsidiannote',
  obsidiandev: 'obsidiandev',
  '/home/developer/projects/obsidiandev': 'obsidiandev',
  '/workspace/projects/obsidiandev': 'obsidiandev',
  'c:/obsidiandev': 'obsidiandev',
  aispace: 'aispace',
  '/home/developer/projects/aispace': 'aispace',
  '/workspace/projects/aispace': 'aispace',
  'c:/godot/aispace': 'aispace',
})

const DEFAULT_GLOBAL_HOOKS_PATH = 'C:/AICore/global/hooks.json'
const DEFAULT_TIMEOUT_MS = 10_000
const MIN_TIMEOUT_MS = 1_000
const MAX_TIMEOUT_MS = 15_000
const MAX_STDOUT_BYTES = 256 * 1024
const MAX_LAST_USER_INPUT_CHARS = 4_000

export function resolveCanonicalHooksWorkspace(rawDir) {
  if (!rawDir || typeof rawDir !== 'string') return null
  const normalized = rawDir.replace(/\\/g, '/').replace(/\/+$/, '').trim()
  if (!normalized || normalized.includes('..')) return null
  const key = WORKSPACE_ALIASES[normalized.toLowerCase()]
  if (!key) return null
  return {
    key,
    root: CANONICAL_WINDOWS_WORKSPACES[key],
  }
}

export function tokenizeCommandLine(command) {
  const input = String(command || '').trim()
  if (!input) return []
  const tokens = []
  let current = ''
  let quote = null
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (quote) {
      if (ch === quote) {
        quote = null
      } else {
        current += ch
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current)
        current = ''
      }
      continue
    }
    current += ch
  }
  if (current.length > 0) {
    tokens.push(current)
  }
  return tokens
}

function normalizeTimeoutMs(rawTimeout) {
  const n = Number(rawTimeout)
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_TIMEOUT_MS
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.round(n * 1000)))
}

function extractEntriesFromSessionStartArray(arr, groupId) {
  if (!Array.isArray(arr)) return []
  const out = []
  arr.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return
    const nested = Array.isArray(item.hooks) ? item.hooks : [item]
    nested.forEach((entry, subIdx) => {
      if (!entry || typeof entry !== 'object') return
      if (entry.type && entry.type !== 'command') return
      const command = typeof entry.command === 'string' ? entry.command.trim() : ''
      if (!command) return
      out.push({
        id: nested.length > 1 || arr.length > 1 ? `${groupId}#${idx}.${subIdx}` : groupId,
        command,
        timeoutMs: normalizeTimeoutMs(entry.timeout),
      })
    })
  })
  return out
}

export function collectSessionStartHooks(rawJson, sourceLabel = 'hooks') {
  if (!rawJson || typeof rawJson !== 'object' || Array.isArray(rawJson)) return []
  const collected = []

  if (Array.isArray(rawJson.SessionStart)) {
    collected.push(...extractEntriesFromSessionStartArray(rawJson.SessionStart, sourceLabel))
  }
  if (rawJson.hooks && typeof rawJson.hooks === 'object' && Array.isArray(rawJson.hooks.SessionStart)) {
    collected.push(...extractEntriesFromSessionStartArray(rawJson.hooks.SessionStart, sourceLabel))
  }

  for (const [groupKey, groupVal] of Object.entries(rawJson)) {
    if (groupKey === 'hooks' || groupKey === 'SessionStart') continue
    if (!groupVal || typeof groupVal !== 'object' || Array.isArray(groupVal)) continue
    if (Array.isArray(groupVal.SessionStart)) {
      collected.push(...extractEntriesFromSessionStartArray(groupVal.SessionStart, groupKey))
    }
  }

  return collected
}

export function extractInjectedMessages(stdout) {
  const raw = String(stdout || '').trim()
  if (!raw) return []

  let parsed = null
  try {
    parsed = JSON.parse(raw)
  } catch {
    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        parsed = JSON.parse(lines[i])
        break
      } catch {
        // keep scanning upward for valid JSON payload
      }
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return []

  const messages = []
  const pushUnique = (val) => {
    if (typeof val !== 'string') return
    const trimmed = val.trim()
    if (trimmed && !messages.includes(trimmed)) {
      messages.push(trimmed)
    }
  }

  if (Array.isArray(parsed.injectSteps)) {
    for (const step of parsed.injectSteps) {
      if (!step || typeof step !== 'object') continue
      if (typeof step.systemMessage === 'string') {
        pushUnique(step.systemMessage)
      } else if (step.systemMessage && typeof step.systemMessage === 'object') {
        pushUnique(step.systemMessage.systemMessage)
      }
    }
  }

  pushUnique(parsed.systemMessage)
  pushUnique(parsed.additionalContext)

  return messages
}

export function executeHookCommand({ command, cwd, stdinPayload, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  return new Promise((resolve) => {
    const tokens = tokenizeCommandLine(command)
    if (tokens.length === 0) {
      resolve({ ok: false, stdout: '', error: 'empty command' })
      return
    }

    const [executable, ...args] = tokens
    let settled = false
    let stdout = ''
    let truncated = false

    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }

    let proc
    try {
      proc = spawn(executable, args, {
        cwd,
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
      })
    } catch (err) {
      finish({ ok: false, stdout: '', error: err instanceof Error ? err.message : String(err) })
      return
    }

    const timer = setTimeout(() => {
      try {
        proc.kill()
      } catch {
        // ignore kill error
      }
      finish({ ok: false, stdout: '', error: `timed out after ${timeoutMs}ms` })
    }, timeoutMs)

    proc.stdout.on('data', (chunk) => {
      if (truncated) return
      const piece = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
      if (Buffer.byteLength(stdout + piece, 'utf8') > MAX_STDOUT_BYTES) {
        truncated = true
        return
      }
      stdout += piece
    })

    proc.on('error', (err) => {
      finish({ ok: false, stdout: '', error: err instanceof Error ? err.message : String(err) })
    })

    proc.on('close', (code) => {
      if (code !== 0) {
        finish({ ok: false, stdout, error: `exit code ${code}` })
        return
      }
      finish({ ok: true, stdout })
    })

    try {
      proc.stdin.write(JSON.stringify(stdinPayload || {}))
      proc.stdin.end()
    } catch {
      // ignore stdin write error if child exited immediately
    }
  })
}

export async function runSessionStartHooks(
  { directory, lastUserInput = '' } = {},
  deps = {},
) {
  const workspace = resolveCanonicalHooksWorkspace(directory)
  if (!workspace) {
    return {
      ok: false,
      status: 400,
      error: 'directory must be one of the 4 canonical workspaces (APISpace, ObsidianNote, ObsidianDev, AISpace)',
      messages: [],
      hooks: [],
    }
  }

  const fsApi = deps.fs || fs
  const runCommand = deps.executeHookCommand || executeHookCommand
  const globalHooksPath = deps.globalHooksPath !== undefined ? deps.globalHooksPath : DEFAULT_GLOBAL_HOOKS_PATH
  const workspaceHooksPath = deps.workspaceHooksPath || path.posix.join(workspace.root, '.agents', 'hooks.json')

  const candidatePaths = [workspaceHooksPath, globalHooksPath].filter(Boolean)
  const hooks = []
  const seenCommands = new Set()

  for (const filePath of candidatePaths) {
    try {
      if (!fsApi.existsSync(filePath)) continue
      const rawText = fsApi.readFileSync(filePath, 'utf8')
      const parsed = JSON.parse(rawText)
      const found = collectSessionStartHooks(parsed, path.basename(filePath))
      for (const h of found) {
        if (seenCommands.has(h.command)) continue
        seenCommands.add(h.command)
        hooks.push(h)
      }
    } catch {
      // fail-open on unreadable or invalid hooks.json
    }
  }

  if (hooks.length === 0) {
    return {
      ok: true,
      workspace: workspace.root,
      messages: [],
      hooks: [],
    }
  }

  const stdinPayload = {
    cwd: workspace.root,
    workspacePaths: [workspace.root],
    lastUserInput: String(lastUserInput || '').slice(0, MAX_LAST_USER_INPUT_CHARS),
  }

  const messages = []
  const hookResults = []

  for (const hook of hooks) {
    const start = Date.now()
    const execRes = await runCommand({
      command: hook.command,
      cwd: workspace.root,
      stdinPayload,
      timeoutMs: hook.timeoutMs,
    })
    const durationMs = Date.now() - start
    const extracted = execRes && execRes.ok ? extractInjectedMessages(execRes.stdout) : []
    for (const msg of extracted) {
      if (!messages.includes(msg)) {
        messages.push(msg)
      }
    }
    hookResults.push({
      id: hook.id,
      ok: Boolean(execRes && execRes.ok),
      messageCount: extracted.length,
      durationMs,
      ...(execRes && !execRes.ok && execRes.error ? { error: execRes.error } : {}),
    })
  }

  return {
    ok: true,
    workspace: workspace.root,
    messages,
    hooks: hookResults,
  }
}
