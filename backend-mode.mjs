import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readDaemonAuthHeader } from './daemon-auth.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const execFileAsync = promisify(execFile)

export const LINUX_PORT = 5001
export const WINDOWS_PORT = 5002
export const WIN_TASK_NAME = 'OpenCodeWinDaemon'
export const WIN_PID_FILE = 'C:/APISpace/opencode-win/opencode-win.pid'
export const SHARED_DB_SYNC_SCRIPT = path.join(__dirname, 'sync_shared_db.py')
export const MACHINE_LOCAL_CONFIG_PATH = 'C:/AICore/machine.local.json'

let currentMode = 'linux'
let windowsOnlyActive = false
let switching = false
let wslUpdateInProgress = false
let pendingTarget = null
let switchPromise = null
let lastError = null
const modeChangeListeners = new Set()

export function onBackendModeChange(listener) {
  if (typeof listener !== 'function') return () => {}
  modeChangeListeners.add(listener)
  return () => {
    modeChangeListeners.delete(listener)
  }
}

function notifyBackendModeChange(event) {
  for (const listener of modeChangeListeners) {
    try {
      listener(event)
    } catch {
      // keep switch path resilient
    }
  }
}

export function isWindowsOnlyMode(deps = {}) {
  if (typeof deps.windowsOnly === 'boolean') return deps.windowsOnly
  const env = deps.env || process.env
  const envMode = String(env?.OPENCODE_BACKEND_MODE || '').trim().toLowerCase()
  if (envMode === 'windows-only' || envMode === 'windows_only' || String(env?.OPENCODE_WINDOWS_ONLY || '').trim() === '1') {
    return true
  }
  const fsApi = deps.fs || fs
  const cfgPath = deps.machineConfigPath || MACHINE_LOCAL_CONFIG_PATH
  try {
    if (fsApi.existsSync(cfgPath)) {
      const raw = String(fsApi.readFileSync(cfgPath, 'utf8') || '').replace(/^\uFEFF/, '')
      const parsed = JSON.parse(raw)
      const cfgMode = String(parsed?.opencode_backend_mode || '').trim().toLowerCase()
      if (cfgMode === 'windows-only' || cfgMode === 'windows_only') {
        return true
      }
    }
  } catch {
    // ignore unreadable machine.local.json
  }
  return false
}

export function getActiveBackendMode() {
  return currentMode
}

export function isBackendModeSwitching() {
  return switching
}

export async function runWslUpdateExclusive(run) {
  wslUpdateInProgress = true
  try {
    return await run()
  } finally {
    wslUpdateInProgress = false
  }
}

export function getActiveDaemonPort() {
  return currentMode === 'windows' ? WINDOWS_PORT : LINUX_PORT
}

export function getActiveDaemonBaseUrl() {
  return `http://127.0.0.1:${getActiveDaemonPort()}`
}

export function getBackendModeStatus() {
  return {
    ok: true,
    mode: currentMode,
    port: getActiveDaemonPort(),
    switching,
    lastError,
    ...(windowsOnlyActive ? { windowsOnly: true } : {}),
  }
}

export function _resetBackendModeForTests() {
  currentMode = 'linux'
  windowsOnlyActive = false
  switching = false
  wslUpdateInProgress = false
  pendingTarget = null
  switchPromise = null
  lastError = null
  modeChangeListeners.clear()
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function defaultExec(cmd, args, opts = {}) {
  return execFileAsync(cmd, args, {
    timeout: opts.timeout ?? 15000,
    windowsHide: true,
  })
}

async function probeDaemonPort(port, deps = {}) {
  const fetchImpl = deps.fetchImpl || globalThis.fetch
  const authHeader = (deps.readAuth || readDaemonAuthHeader)()
  try {
    const headers = {
      Accept: 'application/json',
      ...(authHeader ? { Authorization: authHeader } : {}),
    }
    const res = await fetchImpl(`http://127.0.0.1:${port}/api/info`, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(1500),
    })
    if (!res || !res.ok) return false
    return true
  } catch {
    return false
  }
}

async function waitForDaemonPort(port, timeoutMs, deps = {}) {
  const sleep = deps.sleep || defaultSleep
  const now = deps.now || Date.now
  const deadline = now() + timeoutMs
  while (now() < deadline) {
    if (await probeDaemonPort(port, deps)) return true
    await sleep(400)
  }
  return probeDaemonPort(port, deps)
}

async function syncSharedDbForMode(targetMode, deps = {}) {
  const exec = deps.exec || defaultExec
  const scriptPath = deps.syncScript || SHARED_DB_SYNC_SCRIPT
  const fsApi = deps.fs || fs
  if (deps.skipDbSync) return
  if (!deps.exec && !fsApi.existsSync(scriptPath)) return
  await exec('python', [scriptPath, '--mode', targetMode], { timeout: 25000 })
}

function writeSwitchingSentinel(deps = {}) {
  const fsApi = deps.fs || fs
  const pidFile = deps.winPidFile || WIN_PID_FILE
  try {
    if (typeof fsApi.writeFileSync === 'function') {
      fsApi.mkdirSync?.(path.dirname(pidFile), { recursive: true })
      fsApi.writeFileSync(pidFile, 'switching', 'utf8')
    }
  } catch {
    // non-fatal; worst case watchdog starts linux
  }
}
async function stopLinuxDaemon(deps = {}) {
  const exec = deps.exec || defaultExec
  const wslDistro = deps.wslDistro || 'opencode-jail'
  await exec('wsl.exe', ['-d', wslDistro, '-u', 'root', '--', 'systemctl', 'stop', 'opencode-web.service'], {
    timeout: 15000,
  })
}

async function startLinuxDaemon(deps = {}) {
  const exec = deps.exec || defaultExec
  const wslDistro = deps.wslDistro || 'opencode-jail'
  await exec('wsl.exe', ['-d', wslDistro, '-u', 'root', '--', 'systemctl', 'start', 'opencode-web.service'], {
    timeout: 15000,
  })
}

async function startWindowsDaemon(deps = {}) {
  const exec = deps.exec || defaultExec
  const taskName = deps.winTaskName || WIN_TASK_NAME
  await exec('schtasks.exe', ['/run', '/tn', taskName], { timeout: 10000 })
}

export async function stopWindowsDaemon(deps = {}) {
  const exec = deps.exec || defaultExec
  const taskName = deps.winTaskName || WIN_TASK_NAME
  const pidFile = deps.winPidFile || WIN_PID_FILE
  const fsApi = deps.fs || fs

  try {
    await exec('schtasks.exe', ['/end', '/tn', taskName], { timeout: 8000 })
  } catch {
    // Ignore when task is not currently running
  }

  let rawPid = ''
  try {
    if (fsApi.existsSync(pidFile)) {
      rawPid = String(fsApi.readFileSync(pidFile, 'utf8') || '').trim()
    }
  } catch {
    rawPid = ''
  }

  if (/^\d+$/.test(rawPid)) {
    try {
      const { stdout } = await exec(
        'tasklist.exe',
        ['/FI', `PID eq ${rawPid}`, '/FO', 'CSV', '/NH'],
        { timeout: 5000 },
      )
      if (/opencode\.exe/i.test(String(stdout || ''))) {
        await exec('taskkill.exe', ['/PID', rawPid, '/T', '/F'], { timeout: 8000 })
      }
    } catch {
      // Ignore if PID already exited
    }
  }

  try {
    if (fsApi.existsSync(pidFile)) {
      fsApi.unlinkSync(pidFile)
    }
  } catch {
    // Ignore stale unlink failure
  }
}

export async function switchBackendMode(targetMode, deps = {}) {
  if (targetMode !== 'linux' && targetMode !== 'windows') {
    const err = new Error(`Invalid backend mode: ${String(targetMode)}`)
    err.statusCode = 400
    throw err
  }

  if (wslUpdateInProgress) {
    const err = new Error('OpenCode is checking or updating the WSL backend; wait before switching backends.')
    err.statusCode = 409
    throw err
  }

  const winOnly = windowsOnlyActive || isWindowsOnlyMode(deps)
  if (winOnly) {
    windowsOnlyActive = true
    if (targetMode === 'linux') {
      const err = new Error('Linux WSL2 mode is disabled on this Windows-only workstation')
      err.statusCode = 400
      throw err
    }
    currentMode = 'windows'
    const up = await probeDaemonPort(WINDOWS_PORT, deps)
    if (!up) {
      await startWindowsDaemon(deps).catch(() => {})
      const ready = await waitForDaemonPort(WINDOWS_PORT, deps.winTimeoutMs ?? 15000, deps)
      if (!ready) {
        const err = new Error(`Windows OpenCode daemon did not become ready on :${WINDOWS_PORT}`)
        err.statusCode = 502
        throw err
      }
    }
    lastError = null
    return getBackendModeStatus()
  }

  if (switching) {
    if (pendingTarget === targetMode && switchPromise) {
      return switchPromise
    }
    const err = new Error(`Backend switch to ${pendingTarget} is already in progress`)
    err.statusCode = 409
    throw err
  }

  if (currentMode === targetMode) {
    const port = getActiveDaemonPort()
    const healthy = await probeDaemonPort(port, deps)
    if (healthy) {
      lastError = null
      return getBackendModeStatus()
    }
  }

  switching = true
  pendingTarget = targetMode
  notifyBackendModeChange({ phase: 'switch-start', from: currentMode, to: targetMode })

  const runSwitch = async () => {
    try {
      if (targetMode === 'windows') {
        try {
          writeSwitchingSentinel(deps)
          await stopLinuxDaemon(deps)
          await syncSharedDbForMode('windows', deps)
          await startWindowsDaemon(deps)
          const ready = await waitForDaemonPort(WINDOWS_PORT, deps.winTimeoutMs ?? 15000, deps)
          if (!ready) {
            throw new Error(`Windows OpenCode daemon did not become ready on :${WINDOWS_PORT}`)
          }
          currentMode = 'windows'
          lastError = null
          switching = false
          notifyBackendModeChange({ phase: 'switch-complete', mode: currentMode, port: getActiveDaemonPort() })
          return getBackendModeStatus()
        } catch (winErr) {
          // Auto-rollback to Linux sandbox so the user is never stranded without a daemon
          await stopWindowsDaemon(deps).catch(() => {})
          await syncSharedDbForMode('linux', deps).catch(() => {})
          await startLinuxDaemon(deps).catch(() => {})
          await waitForDaemonPort(LINUX_PORT, deps.linuxTimeoutMs ?? 20000, deps).catch(() => {})
          currentMode = 'linux'
          const msg = winErr instanceof Error ? winErr.message : String(winErr)
          lastError = msg
          notifyBackendModeChange({ phase: 'switch-rollback', mode: currentMode, port: getActiveDaemonPort() })
          const err = new Error(`Failed to start Windows mode (rolled back to Linux): ${msg}`)
          err.statusCode = 502
          throw err
        }
      } else {
        await stopWindowsDaemon(deps)
        await syncSharedDbForMode('linux', deps)
        await startLinuxDaemon(deps)
        const ready = await waitForDaemonPort(LINUX_PORT, deps.linuxTimeoutMs ?? 20000, deps)
        if (!ready) {
          throw new Error(`Linux OpenCode daemon did not become ready on :${LINUX_PORT}`)
        }
        currentMode = 'linux'
        lastError = null
        switching = false
        notifyBackendModeChange({ phase: 'switch-complete', mode: currentMode, port: getActiveDaemonPort() })
        return getBackendModeStatus()
      }
    } catch (err) {
      if (!lastError) {
        lastError = err instanceof Error ? err.message : String(err)
      }
      throw err
    } finally {
      switching = false
      pendingTarget = null
      switchPromise = null
    }
  }

  switchPromise = runSwitch()
  return switchPromise
}

export async function reconcileStartupDefaultMode(deps = {}) {
  if (isWindowsOnlyMode(deps)) {
    windowsOnlyActive = true
    currentMode = 'windows'
    lastError = null
    switching = true
    pendingTarget = 'windows'
    try {
      const winUp = await probeDaemonPort(WINDOWS_PORT, deps)
      if (!winUp) {
        await startWindowsDaemon(deps)
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err)
      console.warn('[backend-mode] Windows-only startup reconciliation warning:', lastError)
    } finally {
      switching = false
      pendingTarget = null
    }
    return getBackendModeStatus()
  }

  windowsOnlyActive = false
  lastError = null
  switching = true
  pendingTarget = 'linux'
  try {
    // Probe-first startup in parallel: adopt an already-running healthy daemon in ~10ms
    // instead of waiting for a stopped port's TCP refusal or killing an active Windows session.
    const [linuxUp, winUp] = await Promise.all([
      probeDaemonPort(LINUX_PORT, deps),
      deps.forceLinuxOnStartup ? Promise.resolve(false) : probeDaemonPort(WINDOWS_PORT, deps),
    ])
    if (linuxUp) {
      currentMode = 'linux'
      return getBackendModeStatus()
    }
    if (winUp) {
      currentMode = 'windows'
      return getBackendModeStatus()
    }
    currentMode = 'linux'
    if (deps.probeOnly) {
      return getBackendModeStatus()
    }
    await stopWindowsDaemon(deps)
    await syncSharedDbForMode('linux', deps)
    await startLinuxDaemon(deps)
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err)
    console.warn('[backend-mode] Startup reconciliation warning:', lastError)
  } finally {
    switching = false
    pendingTarget = null
  }
  return getBackendModeStatus()
}
