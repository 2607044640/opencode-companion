import { describe, test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  LINUX_PORT,
  WINDOWS_PORT,
  WIN_PID_FILE,
  _resetBackendModeForTests,
  getActiveBackendMode,
  getActiveDaemonBaseUrl,
  getActiveDaemonPort,
  getBackendModeStatus,
  reconcileStartupDefaultMode,
  switchBackendMode,
} from './backend-mode.mjs'

describe('backend-mode host controller', () => {
  beforeEach(() => {
    _resetBackendModeForTests()
  })

  test('defaults strictly to linux on :5001', () => {
    assert.equal(getActiveBackendMode(), 'linux')
    assert.equal(getActiveDaemonPort(), LINUX_PORT)
    assert.equal(getActiveDaemonBaseUrl(), 'http://127.0.0.1:5001')
    assert.deepEqual(getBackendModeStatus(), {
      ok: true,
      mode: 'linux',
      port: 5001,
      switching: false,
      lastError: null,
    })
  })

  test('rejects invalid mode with statusCode 400', async () => {
    await assert.rejects(
      () => switchBackendMode('macos' as any),
      (err: any) => err?.statusCode === 400,
    )
  })

  test('switches mutually exclusively to windows :5002 and back to linux :5001', async () => {
    const calls: string[] = []
    let winUp = false
    let linuxUp = true
    let pidExists = true

    const deps = {
      exec: async (cmd: string, args: string[]) => {
        const line = `${cmd} ${args.join(' ')}`
        calls.push(line)
        if (line.includes('systemctl stop')) linuxUp = false
        if (line.includes('systemctl start')) linuxUp = true
        if (line.includes('/run /tn OpenCodeWinDaemon')) winUp = true
        if (line.includes('/end /tn OpenCodeWinDaemon')) winUp = false
        if (line.includes('tasklist.exe')) return { stdout: '"opencode.exe","4321","Console","1","100 K"\r\n', stderr: '' }
        if (line.includes('taskkill.exe')) winUp = false
        return { stdout: '', stderr: '' }
      },
      fetchImpl: async (url: string) => {
        if (url.includes(':5002')) return { ok: winUp } as any
        if (url.includes(':5001')) return { ok: linuxUp } as any
        return { ok: false } as any
      },
      readAuth: () => '',
      sleep: async () => {},
      fs: {
        existsSync: (p: string) => p === WIN_PID_FILE && pidExists,
        readFileSync: () => '4321',
        writeFileSync: () => {
          pidExists = true
        },
        mkdirSync: () => {},
        unlinkSync: () => {
          pidExists = false
        },
      },
    }

    const winStatus = await switchBackendMode('windows', deps)
    assert.equal(winStatus.mode, 'windows')
    assert.equal(winStatus.port, WINDOWS_PORT)
    assert.equal(winStatus.switching, false)
    assert.equal(getActiveBackendMode(), 'windows')
    assert.equal(getActiveDaemonPort(), 5002)
    assert.ok(calls.some((c) => c.includes('systemctl stop opencode-web.service')))
    assert.ok(calls.some((c) => c.includes('sync_shared_db.py --mode windows')))
    assert.ok(calls.some((c) => c.includes('schtasks.exe /run /tn OpenCodeWinDaemon')))

    const linuxStatus = await switchBackendMode('linux', deps)
    assert.equal(linuxStatus.mode, 'linux')
    assert.equal(linuxStatus.port, LINUX_PORT)
    assert.equal(linuxStatus.switching, false)
    assert.equal(getActiveBackendMode(), 'linux')
    assert.equal(pidExists, false)
    assert.ok(calls.some((c) => c.includes('taskkill.exe /PID 4321 /T /F')))
    assert.ok(calls.some((c) => c.includes('sync_shared_db.py --mode linux')))
    assert.ok(calls.some((c) => c.includes('systemctl start opencode-web.service')))
  })

  test('rolls back to linux automatically if windows daemon fails to become healthy', async () => {
    const calls: string[] = []
    let linuxUp = true
    let clock = 0

    const deps = {
      winTimeoutMs: 500,
      linuxTimeoutMs: 500,
      now: () => {
        clock += 200
        return clock
      },
      sleep: async () => {},
      exec: async (cmd: string, args: string[]) => {
        const line = `${cmd} ${args.join(' ')}`
        calls.push(line)
        if (line.includes('systemctl stop')) linuxUp = false
        if (line.includes('systemctl start')) linuxUp = true
        return { stdout: '', stderr: '' }
      },
      fetchImpl: async (url: string) => {
        if (url.includes(':5001')) return { ok: linuxUp } as any
        return { ok: false } as any
      },
      readAuth: () => '',
      fs: {
        existsSync: () => false,
        readFileSync: () => '',
        unlinkSync: () => {},
      },
    }

    await assert.rejects(
      () => switchBackendMode('windows', deps),
      (err: any) => err?.statusCode === 502 && /rolled back to Linux/i.test(err.message),
    )

    assert.equal(getActiveBackendMode(), 'linux')
    assert.equal(getActiveDaemonPort(), LINUX_PORT)
    assert.ok(calls.some((c) => c.includes('systemctl start opencode-web.service')))
  })

  test('guards concurrent conflicting switches with 409', async () => {
    let releaseWin!: () => void
    const gate = new Promise<void>((r) => {
      releaseWin = r
    })

    const deps = {
      exec: async (_cmd: string, args: string[]) => {
        if (args.includes('/run')) await gate
        return { stdout: '', stderr: '' }
      },
      fetchImpl: async () => ({ ok: true }) as any,
      readAuth: () => '',
      sleep: async () => {},
      fs: { existsSync: () => false, readFileSync: () => '', unlinkSync: () => {} },
    }

    const first = switchBackendMode('windows', deps)
    await assert.rejects(
      () => switchBackendMode('linux', deps),
      (err: any) => err?.statusCode === 409,
    )
    releaseWin()
    const res = await first
    assert.equal(res.mode, 'windows')
  })

  test('reconcileStartupDefaultMode forces linux and cleans up orphan windows daemon', async () => {
    const calls: string[] = []
    let linuxUp = false
    const deps = {
      exec: async (cmd: string, args: string[]) => {
        const line = `${cmd} ${args.join(' ')}`
        calls.push(line)
        if (line.includes('systemctl start')) linuxUp = true
        return { stdout: '', stderr: '' }
      },
      fetchImpl: async () => ({ ok: linuxUp }) as any,
      readAuth: () => '',
      fs: { existsSync: () => false, readFileSync: () => '', unlinkSync: () => {} },
    }
    const status = await reconcileStartupDefaultMode(deps)
    assert.equal(status.mode, 'linux')
    assert.ok(calls.some((c) => c.includes('/end /tn OpenCodeWinDaemon')))
    assert.ok(calls.some((c) => c.includes('systemctl start opencode-web.service')))
  })

  test('reconcileStartupDefaultMode adopts an already-healthy windows :5002 daemon instead of killing it', async () => {
    const calls: string[] = []
    const deps = {
      exec: async (cmd: string, args: string[]) => {
        calls.push(`${cmd} ${args.join(' ')}`)
        return { stdout: '', stderr: '' }
      },
      fetchImpl: async (url: string) => {
        if (url.includes(':5002')) return { ok: true } as any
        return { ok: false } as any
      },
      readAuth: () => '',
      fs: { existsSync: () => false, readFileSync: () => '', unlinkSync: () => {} },
    }
    const status = await reconcileStartupDefaultMode(deps)
    assert.equal(status.mode, 'windows')
    assert.equal(status.port, WINDOWS_PORT)
    assert.equal(calls.length, 0, 'Must not stop windows or start linux when :5002 is already healthy')
  })

  test('windows-only mode starts windows :5002 directly without calling wsl and rejects linux switch', async () => {
    const calls: string[] = []
    let winUp = false
    const deps = {
      windowsOnly: true,
      exec: async (cmd: string, args: string[]) => {
        const line = `${cmd} ${args.join(' ')}`
        calls.push(line)
        if (line.includes('/run /tn OpenCodeWinDaemon')) winUp = true
        return { stdout: '', stderr: '' }
      },
      fetchImpl: async (url: string) => {
        if (url.includes(':5002')) return { ok: winUp } as any
        return { ok: false } as any
      },
      readAuth: () => '',
      sleep: async () => {},
      fs: { existsSync: () => false, readFileSync: () => '', unlinkSync: () => {} },
    }
    const status = await reconcileStartupDefaultMode(deps)
    assert.equal(status.mode, 'windows')
    assert.equal(status.port, WINDOWS_PORT)
    assert.equal((status as any).windowsOnly, true)
    assert.ok(calls.some((c) => c.includes('/run /tn OpenCodeWinDaemon')))
    assert.equal(calls.some((c) => c.includes('wsl.exe')), false)

    await assert.rejects(
      () => switchBackendMode('linux', deps),
      (err: any) => err?.statusCode === 400,
    )
  })
})
