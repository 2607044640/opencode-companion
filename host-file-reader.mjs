/**
 * Host workspace file preview resolver for /api/file-content.
 * Owns canonical filename matching and multi-stage disambiguated workspace file reads,
 * delegating sensitive-path filtering and jail-to-Windows mapping to injected guards.
 */
import fs from 'node:fs'
import path from 'node:path'

export function getCanonicalFileKey(pathOrName) {
  if (!pathOrName) return ''
  const base = path.posix.basename(pathOrName).split(/[?#]/)[0]
  const lastDot = base.lastIndexOf('.')
  const ext = lastDot > 0 ? base.slice(lastDot).toLowerCase() : ''
  const nameWithoutExt = ext ? base.slice(0, -ext.length) : base
  const tokens = nameWithoutExt
    .toLowerCase()
    .split(/[^a-z0-9]+/i)
    .filter((tok) => tok.length > 0)
  if (tokens.length === 0) return base.toLowerCase()
  return `${tokens.join('_')}${ext}`
}

function findMatchingFilesInDir(rootDir, targetName, maxDepth = 4, maxMatches = 10) {
  const matches = []
  const targetLower = targetName.toLowerCase()
  const targetKey = getCanonicalFileKey(targetName)
  const IGNORE_DIRS = new Set([
    'node_modules', '.git', '.godot', 'bin', 'obj', 'dist', 'build',
    '.temp', 'temp', '.cache', 'coverage', '.system_generated',
  ])

  function scan(currentDir, depth) {
    if (depth > maxDepth || matches.length >= maxMatches) return
    let entries = []
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        const nameLower = entry.name.toLowerCase()
        if (!IGNORE_DIRS.has(nameLower) && !entry.name.startsWith('.')) {
          scan(path.posix.join(currentDir, entry.name), depth + 1)
        }
      } else if (entry.isFile()) {
        const entryLower = entry.name.toLowerCase()
        if (entryLower === targetLower || (targetKey && getCanonicalFileKey(entry.name) === targetKey)) {
          matches.push(path.posix.join(currentDir, entry.name))
        }
      }
    }
  }

  try {
    if (fs.existsSync(rootDir) && fs.statSync(rootDir).isDirectory()) {
      scan(rootDir.replace(/\\/g, '/'), 1)
    }
  } catch {}

  return matches
}

export function createWorkspaceFileReader({ isSensitiveGitPath, mapKnownJailPathToWindows }) {
  return function readFileFromWorkspace(rawPath, options = {}) {
    if (!rawPath || typeof rawPath !== 'string') {
      return { ok: false, error: 'invalid path' }
    }
    let p = rawPath.trim()
    p = p.replace(/^[`'"]+|[`'"]+$/g, '').trim()
    if (p.startsWith('file:///')) p = p.slice(8)
    else if (p.startsWith('file://')) p = p.slice(7)
    p = p.replace(/^[`'"]+|[`'"]+$/g, '').trim()
    p = p.replace(/#L\d+(?:-[A-Za-z0-9]+)?$/i, '')
    p = p.replace(/#L\d+(?:-\d+)?$/i, '').replace(/:\d+(?::\d+)?$/, '').replace(/\(\d+(?:,\s*\d+)?\)$/, '')
    p = p.replace(/\?[^#]*$/, '')
    try {
      if (p.includes('%')) {
        p = decodeURIComponent(p)
      }
    } catch {}
    p = p.replace(/^[`'"]+|[`'"]+$/g, '').trim()
    if (/^\/[a-zA-Z]:[/\\\\]/.test(p)) p = p.slice(1)
    if (!p) return { ok: false, error: 'invalid path' }

    // Map Godot res:// resource scheme
    if (p.startsWith('res://')) {
      p = `C:/Godot/AISpace/${p.slice(6)}`
    }

    // Refuse sensitive files immediately
    if (isSensitiveGitPath(p)) {
      return { ok: false, error: 'Access denied: sensitive file path' }
    }

    p = mapKnownJailPathToWindows(p)

    // Handle direct workspace name prefix without drive letter (e.g. "AISpace/...", "ObsidianNote/...")
    const wsPrefixMatch = p.match(/^(?:projects\/)?(apispace|aicore|aispace|obsidiannote|obsidiandev)\/(.*)$/i)
    if (wsPrefixMatch) {
      const wsName = wsPrefixMatch[1].toLowerCase()
      const rel = wsPrefixMatch[2]
      const wsBaseMap = {
        aicore: 'C:/AICore',
        aispace: 'C:/Godot/AISpace',
        obsidiannote: 'C:/ObsidianNote',
        obsidiandev: 'C:/ObsidianDev',
        apispace: 'C:/APISpace',
      }
      p = `${wsBaseMap[wsName] || 'C:/APISpace'}/${rel}`
    }

    // Normalize directory context from options if provided
    let activeDir = null
    if (options && typeof options.directory === 'string' && options.directory.trim()) {
      const d = mapKnownJailPathToWindows(options.directory.trim())
      if (/^[a-zA-Z]:[/\\\\]/.test(d)) {
        activeDir = d.replace(/\\/g, '/')
      }
    }

    const workspaceBases = []
    if (activeDir) workspaceBases.push(activeDir)
    const defaultBases = [
      'C:/Godot/AISpace',
      'C:/APISpace',
      'C:/APISpace/opencode-companion',
      'C:/AICore',
      'C:/ObsidianNote',
      'C:/ObsidianDev',
    ]
    for (const b of defaultBases) {
      if (!workspaceBases.includes(b)) workspaceBases.push(b)
    }

    function tryReadFile(filePath) {
      try {
        if (isSensitiveGitPath(filePath)) return null
        if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
          const stats = fs.statSync(filePath)
          if (stats.size > 5_000_000) {
            return { ok: false, error: 'File too large (>5MB)' }
          }
          const content = fs.readFileSync(filePath, 'utf8')
          return {
            ok: true,
            filePath: filePath.replace(/\//g, '\\'),
            fileName: path.basename(filePath),
            content,
            lineCount: content.split('\n').length,
            byteSize: Buffer.byteLength(content, 'utf8'),
          }
        }
      } catch {}
      return null
    }

    function findCanonicalFileInDir(dir, key) {
      if (!key || !fs.existsSync(dir)) return null
      try {
        const files = fs.readdirSync(dir)
        for (const f of files) {
          if (getCanonicalFileKey(f) === key) {
            const matched = tryReadFile(path.posix.join(dir, f))
            if (matched) return matched
          }
        }
      } catch {}
      return null
    }

    // Stage 1: Exact / Absolute candidates
    if (/^[a-zA-Z]:[/\\\\]/.test(p)) {
      const normP = p.replace(/\\/g, '/')
      const direct = tryReadFile(normP)
      if (direct) return direct

      const canonicalMatch = findCanonicalFileInDir(
        path.posix.dirname(normP),
        getCanonicalFileKey(path.posix.basename(normP))
      )
      if (canonicalMatch) return canonicalMatch
    }

    const cleanRel = p.replace(/^[/\\\\]+/, '').replace(/\\/g, '/')
    const targetKey = getCanonicalFileKey(cleanRel)

    // Stage 2: Direct resolution against workspace bases
    for (const base of workspaceBases) {
      const candidate = path.posix.join(base, cleanRel)
      const direct = tryReadFile(candidate)
      if (direct) return direct

      if (!cleanRel.includes('/')) {
        const canonicalMatch = findCanonicalFileInDir(base, targetKey)
        if (canonicalMatch) return canonicalMatch
      }
    }

    // Stage 3: Subdirectory suffix matching (if cleanRel had subdirectories, e.g. "TodoData/Backpack_Meta_D.md")
    if (cleanRel.includes('/')) {
      for (const base of workspaceBases) {
        const baseName = path.posix.basename(base)
        if (cleanRel.toLowerCase().startsWith(baseName.toLowerCase() + '/')) {
          const subRel = cleanRel.slice(baseName.length + 1)
          const direct = tryReadFile(path.posix.join(base, subRel))
          if (direct) return direct
        }
      }
    }

    // Stage 4: Smart Disambiguated Search (for bare filename or partial path)
    // Contract: Find the file across relevant workspaces without ever finding the wrong file.
    const targetName = path.posix.basename(cleanRel)
    const targetSuffix = cleanRel.toLowerCase()

    // 4a. If activeDir is provided, search inside activeDir first
    if (activeDir && fs.existsSync(activeDir)) {
      const localMatches = findMatchingFilesInDir(activeDir, targetName, 5).filter(
        (m) => m.toLowerCase().endsWith(targetSuffix) && !isSensitiveGitPath(m)
      )
      if (localMatches.length === 1) {
        const direct = tryReadFile(localMatches[0])
        if (direct) return direct
      } else if (localMatches.length > 1) {
        const exactCase = localMatches.filter((m) => m.endsWith(cleanRel))
        if (exactCase.length === 1) {
          const direct = tryReadFile(exactCase[0])
          if (direct) return direct
        }
      }
    }

    // 4b. Order bases by domain relevance
    const sortedBases = [...workspaceBases].sort((a, b) => {
      const aLow = a.toLowerCase()
      const bLow = b.toLowerCase()
      const ext = path.posix.extname(targetName).toLowerCase()

      if (['.cs', '.gd', '.tscn', '.tres'].includes(ext)) {
        if (aLow.includes('aispace')) return -1
        if (bLow.includes('aispace')) return 1
      }
      if (['.ts', '.tsx', '.vue', '.html', '.css'].includes(ext)) {
        if (aLow.includes('apispace')) return -1
        if (bLow.includes('apispace')) return 1
      }
      if (targetName.toLowerCase() === 'skill.md' || aLow.includes('aicore')) {
        if (aLow.includes('aicore')) return -1
        if (bLow.includes('aicore')) return 1
      }
      if (ext === '.md') {
        if (aLow.includes('obsidiannote')) return -1
        if (bLow.includes('obsidiannote')) return 1
      }
      return 0
    })

    const allMatches = []
    for (const base of sortedBases) {
      if (!fs.existsSync(base)) continue
      const found = findMatchingFilesInDir(base, targetName, 4).filter(
        (m) => m.toLowerCase().endsWith(targetSuffix) && !isSensitiveGitPath(m)
      )
      for (const f of found) {
        if (!allMatches.includes(f)) allMatches.push(f)
      }
    }

    if (allMatches.length === 1) {
      const direct = tryReadFile(allMatches[0])
      if (direct) return direct
    } else if (allMatches.length > 1) {
      if (activeDir) {
        const activeMatch = allMatches.filter((m) => m.startsWith(activeDir))
        if (activeMatch.length === 1) {
          const direct = tryReadFile(activeMatch[0])
          if (direct) return direct
        }
      }
      return {
        ok: false,
        error: `Ambiguous file: found ${allMatches.length} candidates for ${rawPath}`,
        candidates: allMatches.map((m) => m.replace(/\//g, '\\')),
      }
    }

    return { ok: false, error: `File not found: ${rawPath}` }
  }
}
