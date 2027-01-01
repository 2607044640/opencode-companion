import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export const DEFAULT_SECRET_PATH = path.join(__dirname, 'data', '.opencode-server-secret')
const secretCache = new Map()

export function getDaemonSecret({ secretPath = process.env.OPENCODE_SERVER_SECRET_PATH || DEFAULT_SECRET_PATH, env = process.env } = {}) {
  const fromEnv =
    (env && typeof env.OPENCODE_PASSWORD === 'string' && env.OPENCODE_PASSWORD.trim()) ||
    (env && typeof env.OPENCODE_SERVER_PASSWORD === 'string' && env.OPENCODE_SERVER_PASSWORD.trim()) ||
    ''
  if (fromEnv) return fromEnv

  try {
    if (secretPath) {
      const st = fs.statSync(secretPath)
      const cached = secretCache.get(secretPath)
      if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
        return cached.secret
      }
      const raw = fs.readFileSync(secretPath, 'utf8').trim()
      if (raw) {
        secretCache.set(secretPath, { mtimeMs: st.mtimeMs, size: st.size, secret: raw })
        return raw
      }
    }
  } catch {
    // ignore read failure and return empty string
  }
  return ''
}

export function formatBasicAuthHeader(secret, username = 'opencode') {
  if (!secret || typeof secret !== 'string') return ''
  const token = Buffer.from(`${username}:${secret}`, 'utf8').toString('base64')
  return `Basic ${token}`
}

export function readDaemonAuthHeader(opts = {}) {
  const secret = getDaemonSecret(opts)
  if (!secret) return ''
  const username = (opts.env && opts.env.OPENCODE_USERNAME) || process.env.OPENCODE_USERNAME || 'opencode'
  return formatBasicAuthHeader(secret, username)
}

function writeSecretAtomic(secretPath, secret) {
  const dir = path.dirname(secretPath)
  fs.mkdirSync(dir, { recursive: true })
  const tmpPath = `${secretPath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`
  fs.writeFileSync(tmpPath, `${secret}\n`, { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(tmpPath, secretPath)
  secretCache.delete(secretPath)
}

export function syncWslOpencodeEnvSecret(secret, { wslDistro = 'opencode-jail' } = {}) {
  if (!secret) throw new Error('Cannot sync empty OPENCODE_PASSWORD to WSL')
  const py = [
    'import json, os, pathlib, sys, tempfile',
    "env_path = pathlib.Path('/etc/opencode.env')",
    'pw = json.load(sys.stdin)["secret"]',
    "lines = env_path.read_text(encoding='utf-8').splitlines() if env_path.exists() else []",
    'out = []',
    'found = False',
    'for line in lines:',
    "    if line.startswith('OPENCODE_PASSWORD=') or line.startswith('OPENCODE_SERVER_PASSWORD='):",
    "        if line.startswith('OPENCODE_PASSWORD=') and not found:",
    "            out.append(f'OPENCODE_PASSWORD={pw}')",
    '            found = True',
    '        continue',
    '    out.append(line)',
    'if not found:',
    "    out.append(f'OPENCODE_PASSWORD={pw}')",
    "content = '\\n'.join(out).rstrip('\\n') + '\\n'",
    'fd, tmp = tempfile.mkstemp(dir=str(env_path.parent), prefix=".opencode.env.")',
    "os.fchmod(fd, 0o600)",
    'with os.fdopen(fd, "w", encoding="utf-8") as f:',
    '    f.write(content)',
    'os.chown(tmp, 0, 0)',
    'os.replace(tmp, env_path)',
  ].join('\n')

  const b64 = Buffer.from(py, 'utf8').toString('base64')
  execFileSync(
    'wsl.exe',
    ['-d', wslDistro, '-u', 'root', '--', 'python3', '-c', `import base64; exec(base64.b64decode('${b64}').decode())`],
    { input: JSON.stringify({ secret }), timeout: 15000, stdio: ['pipe', 'pipe', 'pipe'] },
  )
}

export function ensureDaemonSecret({ secretPath = DEFAULT_SECRET_PATH, syncWslEnv = true, wslDistro = 'opencode-jail' } = {}) {
  let secret = getDaemonSecret({ secretPath })
  let created = false
  if (!secret) {
    secret = crypto.randomBytes(24).toString('base64url')
    writeSecretAtomic(secretPath, secret)
    created = true
  } else if (secretPath && !fs.existsSync(secretPath)) {
    writeSecretAtomic(secretPath, secret)
  }

  if (syncWslEnv && process.platform === 'win32') {
    syncWslOpencodeEnvSecret(secret, { wslDistro })
  }

  return { secret, created, secretPath }
}
