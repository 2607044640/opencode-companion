import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { DEFAULT_SECRET_PATH, ensureDaemonSecret, readDaemonAuthHeader } from './daemon-auth.mjs'
import { getActiveBackendMode, isBackendModeSwitching } from './backend-mode.mjs'

const execFileAsync = promisify(execFile)
const __dirname = path.dirname(fileURLToPath(import.meta.url))

export const DEFAULT_STATUS_PATH = path.join(__dirname, 'data', 'opencode-update-status.json')
export const DEFAULT_CONFIG_PATH = path.join(__dirname, 'data', 'opencode-update-config.json')
export const DEFAULT_CACHE_DIR = path.join(__dirname, 'data', 'opencode-cache')
export const DEFAULT_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000
export const MIN_CHECK_INTERVAL_MS = 5000
export const MAX_CHECK_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000
export const DEFAULT_REGISTRY_URL = 'https://registry.npmjs.org/@opencode/cli/latest'
export const DEFAULT_DAEMON_BASE_URL = 'http://127.0.0.1:5001'
export const DEFAULT_WSL_DISTRO = 'opencode-jail'
const MAX_BODY_BYTES = 128 * 1024

export class UpdateError extends Error {
  constructor(message, { phase = 'unknown', code = 'UPDATE_FAILED', detail = '' } = {}) {
    super(message)
    this.name = 'UpdateError'
    this.phase = phase
    this.code = code
    this.detail = detail
  }
}

export function parseVersionString(raw) {
  const s = String(raw || '').trim()
  const match = s.match(/v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/)
  return match ? match[1] : ''
}

export function compareSemver(a, b) {
  const va = parseVersionString(a)
  const vb = parseVersionString(b)
  if (!va && !vb) return 0
  if (!va) return -1
  if (!vb) return 1

  const split = (v) => {
    const [core, pre = ''] = v.split('-', 2)
    const parts = core.split('.').map((n) => Number.parseInt(n, 10) || 0)
    return { parts: [parts[0] || 0, parts[1] || 0, parts[2] || 0], pre }
  }

  const pa = split(va)
  const pb = split(vb)
  for (let i = 0; i < 3; i += 1) {
    if (pa.parts[i] !== pb.parts[i]) {
      return pa.parts[i] > pb.parts[i] ? 1 : -1
    }
  }
  if (pa.pre === pb.pre) return 0
  if (!pa.pre) return 1
  if (!pb.pre) return -1
  return pa.pre > pb.pre ? 1 : -1
}

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return fallback
    const raw = fs.readFileSync(filePath, 'utf8')
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

function atomicWriteJson(filePath, payload) {
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true })
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8')
  fs.renameSync(tmpPath, filePath)
}

export function loadUpdaterConfig({ configPath = DEFAULT_CONFIG_PATH, env = process.env } = {}) {
  const fileCfg = readJsonSafe(configPath, {}) || {}
  const envInterval = Number.parseInt(String(env?.OPENCODE_UPDATE_INTERVAL_MS || ''), 10)
  const rawInterval = Number.isFinite(envInterval) && envInterval >= MIN_CHECK_INTERVAL_MS
    ? envInterval
    : Number.isFinite(Number(fileCfg.checkIntervalMs))
      ? Number(fileCfg.checkIntervalMs)
      : DEFAULT_CHECK_INTERVAL_MS
  const checkIntervalMs = Math.min(
    MAX_CHECK_INTERVAL_MS,
    Math.max(MIN_CHECK_INTERVAL_MS, Math.round(rawInterval)),
  )
  const autoUpdate = typeof fileCfg.autoUpdate === 'boolean' ? fileCfg.autoUpdate : true
  const checkOnStartup = typeof fileCfg.checkOnStartup === 'boolean' ? fileCfg.checkOnStartup : true
  const registryUrl =
    (typeof env?.OPENCODE_UPDATE_REGISTRY_URL === 'string' && env.OPENCODE_UPDATE_REGISTRY_URL.trim()) ||
    (typeof fileCfg.registryUrl === 'string' && fileCfg.registryUrl.trim()) ||
    DEFAULT_REGISTRY_URL

  return {
    checkIntervalMs,
    autoUpdate,
    checkOnStartup,
    registryUrl,
  }
}

export function saveUpdaterConfig(patch, { configPath = DEFAULT_CONFIG_PATH } = {}) {
  const existing = readJsonSafe(configPath, {}) || {}
  const merged = { ...existing }
  if (patch.checkIntervalMs !== undefined) {
    const ms = Number(patch.checkIntervalMs)
    if (!Number.isFinite(ms) || ms < MIN_CHECK_INTERVAL_MS || ms > MAX_CHECK_INTERVAL_MS) {
      throw new UpdateError(
        `checkIntervalMs must be between ${MIN_CHECK_INTERVAL_MS} and ${MAX_CHECK_INTERVAL_MS}`,
        {
          phase: 'config',
          code: 'INVALID_INTERVAL',
        },
      )
    }
    merged.checkIntervalMs = Math.round(ms)
  }
  if (typeof patch.autoUpdate === 'boolean') merged.autoUpdate = patch.autoUpdate
  if (typeof patch.checkOnStartup === 'boolean') merged.checkOnStartup = patch.checkOnStartup
  if (typeof patch.registryUrl === 'string') {
    const trimmed = patch.registryUrl.trim()
    if (trimmed) merged.registryUrl = trimmed
    else delete merged.registryUrl
  }
  atomicWriteJson(configPath, merged)
  return loadUpdaterConfig({ configPath, env: {} })
}

export function createInitialStatus(config) {
  return {
    state: 'idle',
    phase: 'idle',
    currentVersion: null,
    daemonVersion: null,
    daemonApiMode: null,
    latestVersion: null,
    targetVersion: null,
    lastCheckAt: null,
    lastSuccessAt: null,
    lastErrorAt: null,
    lastAttemptAt: null,
    nextCheckAt: null,
    checkIntervalMs: config.checkIntervalMs,
    autoUpdate: config.autoUpdate,
    error: null,
    history: [],
  }
}

export function loadUpdaterStatus({ statusPath = DEFAULT_STATUS_PATH, configPath = DEFAULT_CONFIG_PATH } = {}) {
  const config = loadUpdaterConfig({ configPath })
  const base = createInitialStatus(config)
  const stored = readJsonSafe(statusPath, null)
  if (!stored || typeof stored !== 'object') return base
  return {
    ...base,
    ...stored,
    checkIntervalMs: config.checkIntervalMs,
    autoUpdate: config.autoUpdate,
    history: Array.isArray(stored.history) ? stored.history.slice(0, 10) : [],
  }
}

function appendHistory(existingHistory, entry) {
  const list = Array.isArray(existingHistory) ? existingHistory.slice(0, 9) : []
  return [entry, ...list]
}

const WIN_TO_WSL_MOUNTS = [
  ['c:/apispace', '/home/developer/projects/APISpace'],
  ['c:/aicore', '/home/developer/projects/AICore'],
  ['c:/obsidiannote', '/home/developer/projects/ObsidianNote'],
  ['c:/obsidiandev', '/home/developer/projects/ObsidianDev'],
  ['c:/godot/aispace', '/home/developer/projects/AISpace'],
  ['c:/nullspace', '/home/developer/projects/NullSpace'],
  ['c:/scripts', '/mnt/scripts'],
  ['c:/users/26070/desktop/ai', '/mnt/desktop'],
  ['c:/users/26070/downloads', '/mnt/downloads'],
]

export function windowsPathToWsl(winPath) {
  const normalized = path.resolve(winPath).replace(/\\/g, '/')
  const lower = normalized.toLowerCase()
  for (const [winPrefix, wslPrefix] of WIN_TO_WSL_MOUNTS) {
    if (lower === winPrefix) return wslPrefix
    if (lower.startsWith(`${winPrefix}/`)) {
      return `${wslPrefix}${normalized.slice(winPrefix.length)}`
    }
  }
  const drive = normalized.match(/^([A-Za-z]):\/(.*)$/)
  if (!drive) return normalized
  return `/mnt/${drive[1].toLowerCase()}/${drive[2]}`
}

async function fetchJsonWithTimeout(url, { fetchImpl = globalThis.fetch, headers = {}, timeoutMs = 15000 } = {}) {
  const res = await fetchImpl(url, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  })
  const contentType = res.headers?.get?.('content-type') || ''
  const text = await res.text()
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from ${url}: ${text.slice(0, 300)}`)
  }
  if (contentType && !contentType.toLowerCase().includes('json')) {
    throw new Error(`Expected JSON from ${url} but received ${contentType}`)
  }
  try {
    return JSON.parse(text)
  } catch (err) {
    throw new Error(`Invalid JSON from ${url}: ${err instanceof Error ? err.message : String(err)}`)
  }
}

async function runWslCurlJson(url, { wslDistro = DEFAULT_WSL_DISTRO, timeoutSec = 20, execAsync = execFileAsync } = {}) {
  const { stdout } = await execAsync(
    'wsl.exe',
    [
      '-d',
      wslDistro,
      '-u',
      'root',
      '--',
      'curl',
      '-fsSL',
      '--max-time',
      String(timeoutSec),
      '-x',
      'http://127.0.0.1:3128',
      url,
    ],
    { timeout: (timeoutSec + 5) * 1000, maxBuffer: 4 * 1024 * 1024 },
  )
  return JSON.parse(String(stdout || ''))
}

export async function fetchPackageMetadata(packageUrl, deps = {}) {
  const fetchImpl = deps.fetchImpl || globalThis.fetch
  const wslDistro = deps.wslDistro || DEFAULT_WSL_DISTRO
  const isCustomOverride =
    typeof deps.registryUrl === 'string' && deps.registryUrl !== DEFAULT_REGISTRY_URL

  let primaryError = null
  try {
    return await fetchJsonWithTimeout(packageUrl, { fetchImpl, timeoutMs: 15000 })
  } catch (err) {
    primaryError = err instanceof Error ? err.message : String(err)
  }

  // Only fall back to WSL Squid proxy when reaching real remote registry (not custom/injected test endpoints)
  if (!deps.fetchImpl && !isCustomOverride && packageUrl.startsWith('https://registry.npmjs.org/')) {
    try {
      return await runWslCurlJson(packageUrl, { wslDistro, timeoutSec: 20, execAsync: deps.execAsync })
    } catch (wslErr) {
      const wslMsg = wslErr instanceof Error ? wslErr.message : String(wslErr)
      throw new UpdateError(`Failed to fetch registry metadata (${packageUrl})`, {
        phase: 'check_registry',
        code: 'REGISTRY_UNREACHABLE',
        detail: `Windows fetch error: ${primaryError}\nWSL Squid fallback error: ${wslMsg}`,
      })
    }
  }

  throw new UpdateError(`Failed to fetch registry metadata (${packageUrl}): ${primaryError}`, {
    phase: 'check_registry',
    code: 'REGISTRY_UNREACHABLE',
    detail: primaryError,
  })
}

export async function inspectLocalOpencodeState({
  daemonBaseUrl = DEFAULT_DAEMON_BASE_URL,
  secretPath = DEFAULT_SECRET_PATH,
  wslDistro = DEFAULT_WSL_DISTRO,
  fetchImpl = globalThis.fetch,
  execAsync = execFileAsync,
} = {}) {
  let cliVersion = ''
  let serviceExecStart = ''
  let cliError = ''

  try {
    const pyInspect = [
      'import json, pathlib, subprocess',
      'ver = ""',
      'try:',
      '    out = subprocess.check_output(["timeout", "10s", "/usr/bin/opencode", "--version"], stderr=subprocess.STDOUT, text=True)',
      '    ver = out.strip()',
      'except Exception:',
      '    ver = ""',
      'exec_line = ""',
      'unit = pathlib.Path("/etc/systemd/system/opencode-web.service")',
      'if unit.exists():',
      '    for ln in unit.read_text(encoding="utf-8").splitlines():',
      '        if ln.startswith("ExecStart="):',
      '            exec_line = ln.strip()',
      '            break',
      'print(json.dumps({"cli": ver, "exec": exec_line}))',
    ].join('\n')
    const b64 = Buffer.from(pyInspect, 'utf8').toString('base64')
    const { stdout } = await execAsync(
      'wsl.exe',
      ['-d', wslDistro, '-u', 'root', '--', 'python3', '-c', `import base64; exec(base64.b64decode('${b64}').decode())`],
      { timeout: 15000 },
    )
    const rawOut = String(stdout || '').trim()
    try {
      const parsed = JSON.parse(rawOut || '{}')
      cliVersion = parseVersionString(parsed.cli)
      serviceExecStart = String(parsed.exec || '').trim()
    } catch {
      for (const line of rawOut.split(/\r?\n/)) {
        if (line.startsWith('VER=')) cliVersion = parseVersionString(line.slice(4))
        if (line.startsWith('EXEC=')) serviceExecStart = line.slice(5).trim()
      }
    }
  } catch (err) {
    cliError = err instanceof Error ? err.message : String(err)
  }

  let daemonVersion = ''
  let daemonApiMode = 'unreachable'
  let daemonError = ''
  const authHeader = readDaemonAuthHeader({ secretPath })
  const headers = authHeader ? { Authorization: authHeader } : {}

  try {
    const info = await fetchJsonWithTimeout(`${daemonBaseUrl}/api/info`, { fetchImpl, headers, timeoutMs: 5000 })
    daemonVersion = parseVersionString(info?.version)
    daemonApiMode = 'v2'
  } catch (v2Err) {
    try {
      const health = await fetchJsonWithTimeout(`${daemonBaseUrl}/global/health`, {
        fetchImpl,
        headers,
        timeoutMs: 5000,
      })
      daemonVersion = parseVersionString(health?.version)
      daemonApiMode = 'v1'
    } catch (v1Err) {
      daemonError = `v2(/api/info): ${v2Err instanceof Error ? v2Err.message : String(v2Err)}; v1(/global/health): ${v1Err instanceof Error ? v1Err.message : String(v1Err)}`
    }
  }

  return {
    cliVersion,
    serviceExecStart,
    cliError,
    daemonVersion,
    daemonApiMode,
    daemonError,
  }
}

function verifyBufferIntegrity(buffer, { integrity, shasum, label }) {
  if (integrity && typeof integrity === 'string' && integrity.includes('-')) {
    const [algo, expectedDigest] = integrity.split('-', 2)
    const normalizedAlgo = algo.toLowerCase()
    if (normalizedAlgo === 'sha512' || normalizedAlgo === 'sha256') {
      const actual = crypto.createHash(normalizedAlgo).update(buffer).digest('base64')
      if (actual !== expectedDigest) {
        throw new UpdateError(`Integrity checksum mismatch for ${label}`, {
          phase: 'verify_tarball',
          code: 'INTEGRITY_MISMATCH',
          detail: `Expected ${algo}-${expectedDigest}, got ${algo}-${actual}`,
        })
      }
      return
    }
  }
  if (shasum && typeof shasum === 'string') {
    const actualSha1 = crypto.createHash('sha1').update(buffer).digest('hex')
    if (actualSha1 !== shasum.toLowerCase()) {
      throw new UpdateError(`SHA1 checksum mismatch for ${label}`, {
        phase: 'verify_tarball',
        code: 'SHASUM_MISMATCH',
        detail: `Expected ${shasum}, got ${actualSha1}`,
      })
    }
  }
}

async function downloadAndVerifyTarball({
  url,
  integrity,
  shasum,
  destPath,
  label,
  fetchImpl = globalThis.fetch,
  wslDistro = DEFAULT_WSL_DISTRO,
  execAsync = execFileAsync,
}) {
  if (!url) {
    throw new UpdateError(`Missing tarball URL for ${label}`, {
      phase: 'download',
      code: 'MISSING_TARBALL_URL',
    })
  }
  fs.mkdirSync(path.dirname(destPath), { recursive: true })

  if (fs.existsSync(destPath)) {
    try {
      const existing = fs.readFileSync(destPath)
      verifyBufferIntegrity(existing, { integrity, shasum, label })
      return destPath
    } catch {
      try {
        fs.unlinkSync(destPath)
      } catch {
        // ignore stale corrupt cache cleanup error before re-download
      }
    }
  }

  const partPath = `${destPath}.part.${process.pid}`
  let downloadErr = null
  let buffer = null

  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      signal: AbortSignal.timeout(480_000),
    })
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} downloading ${url}`)
    }
    const arr = await res.arrayBuffer()
    buffer = Buffer.from(arr)
  } catch (err) {
    downloadErr = err instanceof Error ? err.message : String(err)
  }

  if (!buffer && process.platform === 'win32' && url.startsWith('https://')) {
    const wslPart = windowsPathToWsl(partPath)
    try {
      await execAsync(
        'wsl.exe',
        [
          '-d',
          wslDistro,
          '-u',
          'root',
          '--',
          'curl',
          '-fsSL',
          '--max-time',
          '480',
          '-x',
          'http://127.0.0.1:3128',
          '-o',
          wslPart,
          url,
        ],
        { timeout: 500_000 },
      )
      buffer = fs.readFileSync(partPath)
    } catch (wslErr) {
      try {
        if (fs.existsSync(partPath)) fs.unlinkSync(partPath)
      } catch {
        // ignore
      }
      const wslMsg = wslErr instanceof Error ? wslErr.message : String(wslErr)
      throw new UpdateError(`Failed to download ${label}`, {
        phase: 'download',
        code: 'DOWNLOAD_FAILED',
        detail: `Windows fetch error: ${downloadErr}\nWSL Squid download error: ${wslMsg}`,
      })
    }
  }

  if (!buffer) {
    throw new UpdateError(`Failed to download ${label}: ${downloadErr || 'empty response'}`, {
      phase: 'download',
      code: 'DOWNLOAD_FAILED',
      detail: downloadErr || '',
    })
  }

  try {
    verifyBufferIntegrity(buffer, { integrity, shasum, label })
    fs.writeFileSync(partPath, buffer)
    fs.renameSync(partPath, destPath)
    return destPath
  } catch (err) {
    try {
      if (fs.existsSync(partPath)) fs.unlinkSync(partPath)
    } catch {
      // ignore
    }
    if (err instanceof UpdateError) throw err
    throw new UpdateError(`Failed verifying ${label}: ${err instanceof Error ? err.message : String(err)}`, {
      phase: 'verify_tarball',
      code: 'VERIFY_FAILED',
      detail: err instanceof Error ? err.stack || err.message : String(err),
    })
  }
}

function deriveRegistryOrigin(registryUrl) {
  try {
    return new URL(registryUrl).origin
  } catch {
    return 'https://registry.npmjs.org'
  }
}

async function installTarballsIntoWsl({
  targetVersion,
  cliTarballPath,
  archTarballPath,
  pluginTarballPath,
  secretPath = DEFAULT_SECRET_PATH,
  daemonBaseUrl = DEFAULT_DAEMON_BASE_URL,
  wslDistro = DEFAULT_WSL_DISTRO,
  execAsync = execFileAsync,
  fetchImpl = globalThis.fetch,
}) {
  ensureDaemonSecret({ secretPath, syncWslEnv: true, wslDistro })
  const authHeader = readDaemonAuthHeader({ secretPath })

  const wslCliTgz = windowsPathToWsl(cliTarballPath)
  const wslArchTgz = archTarballPath ? windowsPathToWsl(archTarballPath) : ''
  const wslPluginTgz = pluginTarballPath ? windowsPathToWsl(pluginTarballPath) : ''

  const pyInstaller = [
    'import json, os, pathlib, shutil, subprocess, sys, tarfile',
    '',
    'target_ver = os.environ["TARGET_VERSION"]',
    'cli_tgz = os.environ["CLI_TGZ"]',
    'arch_tgz = os.environ.get("ARCH_TGZ", "")',
    'plugin_tgz = os.environ.get("PLUGIN_TGZ", "")',
    '',
    'def extract_pkg(tgz_path, dest_dir):',
    '    dest = pathlib.Path(dest_dir)',
    '    if dest.exists():',
    '        shutil.rmtree(dest)',
    '    dest.mkdir(parents=True, exist_ok=True)',
    '    with tarfile.open(tgz_path, "r:gz") as tf:',
    '        for member in tf.getmembers():',
    '            if member.name == "package" or not member.name.startswith("package/"):',
    '                continue',
    '            rel = member.name[len("package/"):]',
    '            if not rel or ".." in pathlib.PurePosixPath(rel).parts:',
    '                continue',
    '            target = dest / rel',
    '            if member.isdir():',
    '                target.mkdir(parents=True, exist_ok=True)',
    '            elif member.issym() or member.islnk():',
    '                continue',
    '            else:',
    '                target.parent.mkdir(parents=True, exist_ok=True)',
    '                with tf.extractfile(member) as src, open(target, "wb") as dst:',
    '                    shutil.copyfileobj(src, dst)',
    '                os.chmod(target, member.mode & 0o777 or 0o644)',
    '',
    'for stale in pathlib.Path("/opt").glob("opencode-stage-upd-*"):',
    '    shutil.rmtree(stale, ignore_errors=True)',
    '',
    'stage_root = pathlib.Path(f"/opt/opencode-stage-upd-{os.getpid()}")',
    'stage_mod = stage_root / "node_modules" / "@opencode"',
    'try:',
    '    extract_pkg(cli_tgz, stage_mod / "cli")',
    '    if arch_tgz:',
    '        extract_pkg(arch_tgz, stage_mod / "cli-linux-x64")',
    '    arch_bin = stage_mod / "cli-linux-x64" / "bin" / "opencode"',
    '    cli_bin = stage_mod / "cli" / "bin" / "opencode.exe"',
    '    if arch_bin.exists():',
    '        os.chmod(arch_bin, 0o755)',
    '        if cli_bin.parent.exists():',
    '            if cli_bin.exists() or cli_bin.is_symlink():',
    '                cli_bin.unlink()',
    '            shutil.copy2(str(arch_bin), str(cli_bin))',
    '            os.chmod(cli_bin, 0o755)',
    '    # Ensure executable permissions on staged binaries',
    '    for candidate in [stage_mod / "cli" / "bin" / "opencode.exe", stage_mod / "cli" / "bin" / "opencode", arch_bin]:',
    '        if candidate.exists():',
    '            os.chmod(candidate, 0o755)',
    '    # Locate executable wrapper or binary inside staged layout',
    '    stage_bin = None',
    '    for candidate in [cli_bin, stage_mod / "cli" / "bin" / "opencode", arch_bin]:',
    '        if candidate.exists():',
    '            stage_bin = candidate',
    '            break',
    '    if not stage_bin:',
    '        raise RuntimeError("No executable opencode binary found in staged @opencode/cli package")',
    '    ver_proc = subprocess.run(["timeout", "10s", str(stage_bin), "--version"], capture_output=True, text=True)',
    '    if ver_proc.returncode != 0 or target_ver not in (ver_proc.stdout + ver_proc.stderr):',
    '        raise RuntimeError(f"Staged binary verification failed rc={ver_proc.returncode} out={ver_proc.stdout!r} err={ver_proc.stderr!r}")',
    '',
    '    # Remove legacy opencode-ai if present, then swap @opencode cleanly',
    '    if pathlib.Path("/usr/lib/node_modules/opencode-ai").exists():',
    '        subprocess.run(["npm", "uninstall", "-g", "--prefix", "/usr", "opencode-ai"], check=False, capture_output=True)',
    '',
    '    live_mod_parent = pathlib.Path("/usr/lib/node_modules/@opencode")',
    '    bak_mod_parent = pathlib.Path("/usr/lib/node_modules/.opencode.updater.bak")',
    '    shutil.rmtree(bak_mod_parent, ignore_errors=True)',
    '    if live_mod_parent.exists():',
    '        shutil.move(str(live_mod_parent), str(bak_mod_parent))',
    '    shutil.move(str(stage_mod), str(live_mod_parent))',
    '',
    '    rel_bin = os.path.relpath(str(live_mod_parent / stage_bin.relative_to(stage_mod)), "/usr/bin")',
    '    for link_name in ("opencode", "opencode2"):',
    '        link_path = pathlib.Path("/usr/bin") / link_name',
    '        if link_path.is_symlink() or link_path.exists():',
    '            link_path.unlink()',
    '        link_path.symlink_to(rel_bin)',
    '',
    '    if plugin_tgz:',
    '        cfg_mod = pathlib.Path("/home/developer/.config/opencode/node_modules/@opencode/plugin")',
    '        extract_pkg(plugin_tgz, cfg_mod)',
    '        subprocess.run(["chown", "-R", "developer:developer", "/home/developer/.config/opencode/node_modules"], check=False)',
    '        pkg_json = pathlib.Path("/home/developer/.config/opencode/package.json")',
    '        if pkg_json.exists():',
    '            data = json.loads(pkg_json.read_text(encoding="utf-8"))',
    '            deps = data.setdefault("dependencies", {})',
    '            deps["@opencode/plugin"] = target_ver',
    '            pkg_json.write_text(json.dumps(data, indent=2) + "\\n", encoding="utf-8")',
    '            subprocess.run(["chown", "developer:developer", str(pkg_json)], check=False)',
    '',
    '    # Ensure systemd unit runs V2 serve',
    '    unit_path = pathlib.Path("/etc/systemd/system/opencode-web.service")',
    '    if unit_path.exists():',
    '        unit_text = unit_path.read_text(encoding="utf-8")',
    '        new_text = unit_text.replace("ExecStart=/usr/bin/opencode web ", "ExecStart=/usr/bin/opencode serve ")',
    '        if new_text != unit_text:',
    '            unit_path.write_text(new_text, encoding="utf-8")',
    '            subprocess.run(["systemctl", "daemon-reload"], check=True)',
    '',
    '    subprocess.run(["systemctl", "restart", "opencode-web.service"], check=True)',
    '    print(f"INSTALLED_AND_RESTARTED:{target_ver}")',
    'finally:',
    '    shutil.rmtree(stage_root, ignore_errors=True)',
  ].join('\n')

  const b64 = Buffer.from(pyInstaller, 'utf8').toString('base64')
  try {
    await execAsync(
      'wsl.exe',
      [
        '-d',
        wslDistro,
        '-u',
        'root',
        '--',
        'env',
        `TARGET_VERSION=${targetVersion}`,
        `CLI_TGZ=${wslCliTgz}`,
        `ARCH_TGZ=${wslArchTgz}`,
        `PLUGIN_TGZ=${wslPluginTgz}`,
        'python3',
        '-c',
        `import base64; exec(base64.b64decode('${b64}').decode())`,
      ],
      { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 },
    )
  } catch (err) {
    let journalTail = ''
    try {
      const { stdout: jOut } = await execAsync(
        'wsl.exe',
        ['-d', wslDistro, '-u', 'root', '--', 'journalctl', '-u', 'opencode-web', '-n', '15', '--no-pager'],
        { timeout: 10_000 },
      )
      journalTail = String(jOut || '')
    } catch {
      // ignore journalctl read failure
    }
    const detail = [
      err?.stderr ? `stderr:\n${String(err.stderr).slice(-2000)}` : '',
      err?.message ? `error: ${err.message}` : '',
      journalTail ? `journal:\n${journalTail.slice(-1500)}` : '',
    ]
      .filter(Boolean)
      .join('\n\n')
    throw new UpdateError(`Failed installing/restarting OpenCode ${targetVersion}`, {
      phase: 'install',
      code: 'WSL_INSTALL_FAILED',
      detail: detail.slice(-4000),
    })
  }

  // Wait up to 60s for V2 daemon HTTP /api/info + /api/plugin + /api/command
  const deadline = Date.now() + 60_000
  const headers = authHeader ? { Authorization: authHeader } : {}
  let lastVerifyErr = 'timeout waiting for daemon'

  while (Date.now() < deadline) {
    try {
      const info = await fetchJsonWithTimeout(`${daemonBaseUrl}/api/info`, { fetchImpl, headers, timeoutMs: 4000 })
      const liveVer = parseVersionString(info?.version)
      if (liveVer !== targetVersion) {
        lastVerifyErr = `Daemon reported version '${liveVer || info?.version}' instead of '${targetVersion}'`
        await new Promise((r) => setTimeout(r, 1500))
        continue
      }

      const locDir = '/home/developer/projects'
      const pluginsPayload = await fetchJsonWithTimeout(
        `${daemonBaseUrl}/api/plugin?location%5Bdirectory%5D=${encodeURIComponent(locDir)}`,
        { fetchImpl, headers, timeoutMs: 5000 },
      )
      const plugins = Array.isArray(pluginsPayload?.data) ? pluginsPayload.data : []
      const failedPlugins = plugins.filter((p) => p?.state?.status === 'failed')
      if (failedPlugins.length > 0) {
        const names = failedPlugins.map((p) => `${p.id}: ${p.state?.error || 'failed'}`).join('; ')
        throw new UpdateError(`OpenCode ${targetVersion} started with failed plugins: ${names}`, {
          phase: 'verify_health',
          code: 'PLUGIN_LOAD_FAILED',
          detail: names,
        })
      }

      await fetchJsonWithTimeout(
        `${daemonBaseUrl}/api/command?location%5Bdirectory%5D=${encodeURIComponent(locDir)}`,
        { fetchImpl, headers, timeoutMs: 5000 },
      )
      await finalizeWslBackup({ wslDistro, execAsync, rollback: false })
      return {
        daemonVersion: liveVer,
        pluginCount: plugins.length,
      }
    } catch (err) {
      if (err instanceof UpdateError) {
        await finalizeWslBackup({ wslDistro, execAsync, rollback: true }).catch(() => {})
        throw err
      }
      lastVerifyErr = err instanceof Error ? err.message : String(err)
      await new Promise((r) => setTimeout(r, 1500))
    }
  }

  await finalizeWslBackup({ wslDistro, execAsync, rollback: true }).catch(() => {})
  throw new UpdateError(`OpenCode ${targetVersion} health verification timed out`, {
    phase: 'verify_health',
    code: 'HEALTH_TIMEOUT',
    detail: lastVerifyErr,
  })
}

async function finalizeWslBackup({ wslDistro = DEFAULT_WSL_DISTRO, execAsync = execFileAsync, rollback = false }) {
  const pyFinalize = [
    'import pathlib, shutil, subprocess',
    'live = pathlib.Path("/usr/lib/node_modules/@opencode")',
    'bak = pathlib.Path("/usr/lib/node_modules/.opencode.updater.bak")',
    rollback
      ? 'if bak.exists():\n    shutil.rmtree(live, ignore_errors=True)\n    shutil.move(str(bak), str(live))\n    subprocess.run(["systemctl", "restart", "opencode-web.service"], check=False)'
      : 'shutil.rmtree(bak, ignore_errors=True)',
  ].join('\n')
  const b64 = Buffer.from(pyFinalize, 'utf8').toString('base64')
  await execAsync(
    'wsl.exe',
    ['-d', wslDistro, '-u', 'root', '--', 'python3', '-c', `import base64; exec(base64.b64decode('${b64}').decode())`],
    { timeout: 20_000 },
  )
}

let inFlightRun = null
let inFlightOpts = null
let schedulerTimer = null
let startupTimer = null

export async function checkAndUpdateOpencode({
  force = false,
  checkOnly = false,
  simulateError = null,
  statusPath = DEFAULT_STATUS_PATH,
  configPath = DEFAULT_CONFIG_PATH,
  secretPath = DEFAULT_SECRET_PATH,
  cacheDir = DEFAULT_CACHE_DIR,
  daemonBaseUrl = DEFAULT_DAEMON_BASE_URL,
  wslDistro = DEFAULT_WSL_DISTRO,
  registryUrl,
  fetchImpl = globalThis.fetch,
  execAsync = execFileAsync,
  installFn = installTarballsIntoWsl,
} = {}) {
  if (inFlightRun) {
    if (force && !checkOnly && inFlightOpts && (!inFlightOpts.force || inFlightOpts.checkOnly)) {
      await inFlightRun.catch(() => {})
      return checkAndUpdateOpencode({
        force,
        checkOnly,
        simulateError,
        statusPath,
        configPath,
        secretPath,
        cacheDir,
        daemonBaseUrl,
        wslDistro,
        registryUrl,
        fetchImpl,
        execAsync,
        installFn,
      })
    }
    return inFlightRun
  }

  const run = async () => {
    const startedAt = new Date().toISOString()
    const config = loadUpdaterConfig({ configPath })
    const effectiveRegistryUrl = registryUrl || config.registryUrl
    let status = loadUpdaterStatus({ statusPath, configPath })

    if (!force && (getActiveBackendMode() === 'windows' || isBackendModeSwitching())) {
      console.log('[opencode-updater] skipped: active mode is windows or switching')
      return status
    }

    const persist = (patch) => {
      status = {
        ...status,
        ...patch,
        checkIntervalMs: config.checkIntervalMs,
        autoUpdate: config.autoUpdate,
      }
      atomicWriteJson(statusPath, status)
      return status
    }

    persist({
      state: 'checking',
      phase: 'check_registry',
      lastAttemptAt: startedAt,
      error: null,
    })

    try {
      if (simulateError) {
        throw new UpdateError(simulateError.message || 'Simulated auto-update failure', {
          phase: simulateError.phase || 'check_registry',
          code: simulateError.code || 'SIMULATED_ERROR',
          detail: simulateError.detail || 'Triggered via simulated failure check',
        })
      }

      const cliMeta = await fetchPackageMetadata(effectiveRegistryUrl, {
        fetchImpl,
        wslDistro,
        registryUrl: effectiveRegistryUrl,
        execAsync,
      })
      const latestVersion = parseVersionString(cliMeta?.version)
      if (!latestVersion || !cliMeta?.dist?.tarball) {
        throw new UpdateError('Registry response missing valid version or tarball URL', {
          phase: 'check_registry',
          code: 'INVALID_REGISTRY_PAYLOAD',
          detail: JSON.stringify(cliMeta || {}).slice(0, 1000),
        })
      }

      persist({ phase: 'check_local', latestVersion })
      const local = await inspectLocalOpencodeState({
        daemonBaseUrl,
        secretPath,
        wslDistro,
        fetchImpl,
        execAsync,
      })

      if (!local.cliVersion && !local.daemonVersion) {
        throw new UpdateError('Cannot determine installed OpenCode version in WSL or on :5001', {
          phase: 'check_local',
          code: 'LOCAL_VERSION_UNKNOWN',
          detail: `cliError=${local.cliError || 'none'}\ndaemonError=${local.daemonError || 'none'}`,
        })
      }

      const daemonOutdated =
        local.daemonApiMode === 'unreachable' ||
        compareSemver(latestVersion, local.daemonVersion || local.cliVersion) > 0
      if (!local.cliVersion && !daemonOutdated) {
        throw new UpdateError('Installed CLI version could not be read cleanly in WSL', {
          phase: 'check_local',
          code: 'LOCAL_VERSION_UNKNOWN',
          detail: `cliError=${local.cliError || 'empty --version output'}; daemonVersion=${local.daemonVersion || 'none'}`,
        })
      }

      const currentVersion = local.cliVersion || local.daemonVersion
      const cliOutdated = compareSemver(latestVersion, local.cliVersion) > 0
      const serviceNeedsV2 =
        compareSemver(latestVersion, '2.0.0') >= 0 &&
        local.serviceExecStart.includes('/usr/bin/opencode web ')

      const needsUpgrade = Boolean(cliOutdated || daemonOutdated || serviceNeedsV2)
      const nowIso = new Date().toISOString()
      const nextCheckAt = new Date(Date.now() + config.checkIntervalMs).toISOString()

      if (!needsUpgrade) {
        const entry = { at: nowIso, result: 'up_to_date', version: currentVersion }
        return persist({
          state: 'up_to_date',
          phase: 'complete',
          currentVersion,
          daemonVersion: local.daemonVersion || currentVersion,
          daemonApiMode: local.daemonApiMode,
          latestVersion,
          targetVersion: null,
          lastCheckAt: nowIso,
          lastSuccessAt: nowIso,
          nextCheckAt,
          error: null,
          history: appendHistory(status.history, entry),
        })
      }

      if (checkOnly || (!config.autoUpdate && !force)) {
        const entry = { at: nowIso, result: 'update_available', version: latestVersion }
        return persist({
          state: 'idle',
          phase: 'check_local',
          currentVersion,
          daemonVersion: local.daemonVersion,
          daemonApiMode: local.daemonApiMode,
          latestVersion,
          targetVersion: latestVersion,
          lastCheckAt: nowIso,
          nextCheckAt,
          error: null,
          history: appendHistory(status.history, entry),
        })
      }

      if (!force && (getActiveBackendMode() === 'windows' || isBackendModeSwitching())) {
        console.log('[opencode-updater] aborted upgrade: backend mode switched to windows')
        return status
      }

      // Perform upgrade
      persist({
        state: 'updating',
        phase: 'download',
        currentVersion,
        daemonVersion: local.daemonVersion,
        daemonApiMode: local.daemonApiMode,
        latestVersion,
        targetVersion: latestVersion,
      })

      const origin = deriveRegistryOrigin(effectiveRegistryUrl)
      const versionedArchUrl = `${origin}/@opencode/cli-linux-x64/${latestVersion}`
      const versionedPluginUrl = `${origin}/@opencode/plugin/${latestVersion}`

      const archMeta = cliMeta?.optionalDependencies?.['@opencode/cli-linux-x64']
        ? await fetchPackageMetadata(versionedArchUrl, {
            fetchImpl,
            wslDistro,
            registryUrl: effectiveRegistryUrl,
            execAsync,
          })
        : null
      let pluginMeta = null
      try {
        pluginMeta = await fetchPackageMetadata(versionedPluginUrl, {
          fetchImpl,
          wslDistro,
          registryUrl: effectiveRegistryUrl,
          execAsync,
        })
      } catch {
        // Optional SDK sync; CLI ships bundled plugin runtime when absent
      }

      const cliTarballPath = await downloadAndVerifyTarball({
        url: cliMeta.dist.tarball,
        integrity: cliMeta.dist.integrity,
        shasum: cliMeta.dist.shasum,
        destPath: path.join(cacheDir, `cli-${latestVersion}.tgz`),
        label: `@opencode/cli@${latestVersion}`,
        fetchImpl,
        wslDistro,
        execAsync,
      })

      const archTarballPath = archMeta?.dist?.tarball
        ? await downloadAndVerifyTarball({
            url: archMeta.dist.tarball,
            integrity: archMeta.dist.integrity,
            shasum: archMeta.dist.shasum,
            destPath: path.join(cacheDir, `cli-linux-x64-${latestVersion}.tgz`),
            label: `@opencode/cli-linux-x64@${latestVersion}`,
            fetchImpl,
            wslDistro,
            execAsync,
          })
        : ''

      const pluginTarballPath = pluginMeta?.dist?.tarball
        ? await downloadAndVerifyTarball({
            url: pluginMeta.dist.tarball,
            integrity: pluginMeta.dist.integrity,
            shasum: pluginMeta.dist.shasum,
            destPath: path.join(cacheDir, `plugin-${latestVersion}.tgz`),
            label: `@opencode/plugin@${latestVersion}`,
            fetchImpl,
            wslDistro,
            execAsync,
          })
        : ''

      persist({ phase: 'install' })
      const installed = await installFn({
        targetVersion: latestVersion,
        cliTarballPath,
        archTarballPath,
        pluginTarballPath,
        secretPath,
        daemonBaseUrl,
        wslDistro,
        execAsync,
        fetchImpl,
      })

      // Prune stale cached tarballs after verified upgrade
      try {
        if (fs.existsSync(cacheDir)) {
          for (const entryName of fs.readdirSync(cacheDir)) {
            if (!entryName.includes(latestVersion)) {
              fs.unlinkSync(path.join(cacheDir, entryName))
            }
          }
        }
      } catch {
        // cache cleanup non-fatal
      }

      const doneAt = new Date().toISOString()
      const entry = {
        at: doneAt,
        result: 'updated',
        fromVersion: currentVersion,
        version: latestVersion,
      }
      return persist({
        state: 'updated',
        phase: 'complete',
        currentVersion: latestVersion,
        daemonVersion: installed?.daemonVersion || latestVersion,
        daemonApiMode: 'v2',
        latestVersion,
        targetVersion: latestVersion,
        lastCheckAt: doneAt,
        lastSuccessAt: doneAt,
        nextCheckAt: new Date(Date.now() + config.checkIntervalMs).toISOString(),
        error: null,
        history: appendHistory(status.history, entry),
      })
    } catch (err) {
      const occurredAt = new Date().toISOString()
      const updateErr =
        err instanceof UpdateError
          ? err
          : new UpdateError(err instanceof Error ? err.message : String(err), {
              phase: status.phase || 'unknown',
              code: 'UNEXPECTED_ERROR',
              detail: err instanceof Error ? err.stack || err.message : String(err),
            })

      const errorRecord = {
        message: updateErr.message,
        phase: updateErr.phase,
        code: updateErr.code,
        detail: updateErr.detail || '',
        occurredAt,
      }

      console.error(`[opencode-updater] ERROR (${errorRecord.phase}/${errorRecord.code}): ${errorRecord.message}`)
      return persist({
        state: 'error',
        phase: errorRecord.phase,
        lastCheckAt: occurredAt,
        lastErrorAt: occurredAt,
        nextCheckAt: new Date(Date.now() + config.checkIntervalMs).toISOString(),
        error: errorRecord,
        history: appendHistory(status.history, {
          at: occurredAt,
          result: 'error',
          phase: errorRecord.phase,
          code: errorRecord.code,
          message: errorRecord.message,
        }),
      })
    }
  }

  inFlightOpts = { force: Boolean(force), checkOnly: Boolean(checkOnly) }
  inFlightRun = run().finally(() => {
    inFlightRun = null
    inFlightOpts = null
  })
  return inFlightRun
}

export function stopAutoUpdateScheduler() {
  if (startupTimer) {
    clearTimeout(startupTimer)
    startupTimer = null
  }
  if (schedulerTimer) {
    clearInterval(schedulerTimer)
    schedulerTimer = null
  }
}

export function startAutoUpdateScheduler(opts = {}) {
  stopAutoUpdateScheduler()
  const config = loadUpdaterConfig({ configPath: opts.configPath })

  if (config.checkOnStartup) {
    startupTimer = setTimeout(() => {
      startupTimer = null
      void checkAndUpdateOpencode(opts)
    }, opts.startupDelayMs ?? 3000)
    if (typeof startupTimer.unref === 'function') startupTimer.unref()
  }

  schedulerTimer = setInterval(() => {
    const liveCfg = loadUpdaterConfig({ configPath: opts.configPath })
    if (liveCfg.checkIntervalMs !== config.checkIntervalMs) {
      startAutoUpdateScheduler({ ...opts, startupDelayMs: liveCfg.checkIntervalMs })
      return
    }
    void checkAndUpdateOpencode(opts)
  }, config.checkIntervalMs)
  if (typeof schedulerTimer.unref === 'function') schedulerTimer.unref()

  return {
    checkIntervalMs: config.checkIntervalMs,
    checkOnStartup: config.checkOnStartup,
    autoUpdate: config.autoUpdate,
  }
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  })
  res.end(JSON.stringify(payload))
}

function sendOptions(res) {
  res.writeHead(204, {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  })
  res.end()
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let bytes = 0
    req.on('data', (chunk) => {
      bytes += chunk.length
      if (bytes > MAX_BODY_BYTES) {
        reject(new Error('Request body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim()
      if (!text) {
        resolve({})
        return
      }
      try {
        resolve(JSON.parse(text))
      } catch {
        reject(new Error('Invalid JSON body'))
      }
    })
    req.on('error', reject)
  })
}

export async function handleUpdaterApi(req, res, deps = {}) {
  const rawUrl = req.url || ''
  const queryAt = rawUrl.indexOf('?')
  const url = queryAt >= 0 ? rawUrl.slice(0, queryAt) : rawUrl
  if (!url.startsWith('/api/opencode-update')) {
    return false
  }

  if (req.method === 'OPTIONS') {
    sendOptions(res)
    return true
  }

  const statusPath = deps.statusPath || DEFAULT_STATUS_PATH
  const configPath = deps.configPath || DEFAULT_CONFIG_PATH

  if (url === '/api/opencode-update' && req.method === 'GET') {
    const status = loadUpdaterStatus({ statusPath, configPath })
    sendJson(res, 200, { ok: true, status })
    return true
  }

  if (url === '/api/opencode-update/check' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req)
      const status = await checkAndUpdateOpencode({
        ...deps,
        force: body?.force !== false,
        checkOnly: Boolean(body?.checkOnly),
        simulateError: body?.simulateError || null,
      })
      sendJson(res, status.state === 'error' ? 500 : 200, { ok: status.state !== 'error', status })
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (url === '/api/opencode-update/config' && (req.method === 'POST' || req.method === 'PUT')) {
    try {
      const body = await readJsonBody(req)
      const config = saveUpdaterConfig(body || {}, { configPath })
      if (!deps.skipSchedulerRestart) {
        startAutoUpdateScheduler({ configPath, statusPath, startupDelayMs: config.checkIntervalMs })
      }
      const status = loadUpdaterStatus({ statusPath, configPath })
      sendJson(res, 200, { ok: true, config, status })
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (url === '/api/opencode-update/clear-error' && req.method === 'POST') {
    const current = loadUpdaterStatus({ statusPath, configPath })
    const cleared = {
      ...current,
      state: current.currentVersion ? 'idle' : current.state,
      error: null,
    }
    atomicWriteJson(statusPath, cleared)
    sendJson(res, 200, { ok: true, status: cleared })
    return true
  }

  sendJson(res, 405, { ok: false, error: 'method not allowed' })
  return true
}
