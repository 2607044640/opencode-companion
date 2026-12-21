import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import {
  resolveCanonicalHooksWorkspace,
  tokenizeCommandLine,
  collectSessionStartHooks,
  extractInjectedMessages,
  runSessionStartHooks,
} from './host-session-hooks.mjs'
import { handleHostApi } from './host-api.mjs'

function makeMockReqRes(method: string, url: string, bodyObj?: unknown) {
  const chunks = bodyObj !== undefined ? [Buffer.from(JSON.stringify(bodyObj), 'utf8')] : []
  const req: any = Readable.from(chunks)
  req.method = method
  req.url = url
  req.headers = { 'content-type': 'application/json' }

  let rawBody = ''
  const headers: Record<string, string> = {}
  const res: any = {
    statusCode: 0,
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = v
    },
    writeHead(code: number, hdrs: Record<string, string> = {}) {
      res.statusCode = code
      for (const [k, v] of Object.entries(hdrs)) {
        headers[k.toLowerCase()] = v
      }
    },
    end(chunk?: string) {
      if (chunk) rawBody += chunk
    },
  }

  return handleHostApi(req, res).then((handled: boolean) => ({
    handled,
    statusCode: res.statusCode,
    headers,
    json: rawBody ? JSON.parse(rawBody) : null,
  }))
}

describe('host-session-hooks workspace allowlist and parser', () => {
  test('maps canonical jail, Windows, and alias paths to Windows roots and rejects outsiders', () => {
    assert.deepEqual(resolveCanonicalHooksWorkspace('/home/developer/projects/AISpace'), {
      key: 'aispace',
      root: 'C:/Godot/AISpace',
    })
    assert.deepEqual(resolveCanonicalHooksWorkspace('C:\\Godot\\AISpace\\'), {
      key: 'aispace',
      root: 'C:/Godot/AISpace',
    })
    assert.deepEqual(resolveCanonicalHooksWorkspace('/workspace/projects/APISpace'), {
      key: 'apispace',
      root: 'C:/APISpace',
    })
    assert.deepEqual(resolveCanonicalHooksWorkspace('ObsidianNote'), {
      key: 'obsidiannote',
      root: 'C:/ObsidianNote',
    })
    assert.deepEqual(resolveCanonicalHooksWorkspace('C:/ObsidianDev'), {
      key: 'obsidiandev',
      root: 'C:/ObsidianDev',
    })

    assert.equal(resolveCanonicalHooksWorkspace('C:/Windows/System32'), null)
    assert.equal(resolveCanonicalHooksWorkspace('/tmp/evil'), null)
    assert.equal(resolveCanonicalHooksWorkspace('C:/Godot/AISpace/../A1Addons'), null)
    assert.equal(resolveCanonicalHooksWorkspace(''), null)
  })

  test('tokenizes command lines with quoted paths without shell interpolation', () => {
    assert.deepEqual(
      tokenizeCommandLine('python C:/AICore/skills/A1AddonHub/scripts/a1addons.py session-hook'),
      ['python', 'C:/AICore/skills/A1AddonHub/scripts/a1addons.py', 'session-hook'],
    )
    assert.deepEqual(
      tokenizeCommandLine('python "C:/Program Files/tool.py" --flag \'a b\''),
      ['python', 'C:/Program Files/tool.py', '--flag', 'a b'],
    )
  })

  test('collects SessionStart command hooks across Antigravity hooks.json layouts and ignores other lifecycle events', () => {
    const parsed = {
      'safety-validator': {
        PreToolUse: [{ hooks: [{ type: 'command', command: 'python validate.py', timeout: 10 }] }],
        PostToolUse: [{ hooks: [{ type: 'command', command: 'python validate.py --post', timeout: 15 }] }],
      },
      'auto-git-commit': {
        Stop: [{ type: 'command', command: 'python auto_git_commit.py', timeout: 30 }],
      },
      'a1addons-session-check': {
        SessionStart: [
          {
            type: 'command',
            command: 'python C:/AICore/skills/A1AddonHub/scripts/a1addons.py session-hook',
            timeout: 10,
          },
        ],
      },
      'nested-group': {
        SessionStart: [
          {
            hooks: [
              { type: 'command', command: 'python C:/AICore/scripts/nested.py', timeout: 999 },
              { type: 'prompt', command: 'ignored-non-command' },
            ],
          },
        ],
      },
    }

    const hooks = collectSessionStartHooks(parsed)
    assert.equal(hooks.length, 2)
    assert.deepEqual(hooks[0], {
      id: 'a1addons-session-check',
      command: 'python C:/AICore/skills/A1AddonHub/scripts/a1addons.py session-hook',
      timeoutMs: 10_000,
    })
    assert.deepEqual(hooks[1], {
      id: 'nested-group#0.0',
      command: 'python C:/AICore/scripts/nested.py',
      timeoutMs: 15_000,
    })
  })

  test('extracts Antigravity SessionStart protojson systemMessage and returns empty for clean {}', () => {
    assert.deepEqual(extractInjectedMessages('{}'), [])
    assert.deepEqual(extractInjectedMessages('   '), [])
    assert.deepEqual(extractInjectedMessages('not-json'), [])

    const protojson = JSON.stringify({
      injectSteps: [
        {
          systemMessage: {
            systemMessage: '[A1AddonHub Session Check]\n- ForageSim (1 hub update(s)): A1UI(+1)',
          },
        },
      ],
    })
    assert.deepEqual(extractInjectedMessages(protojson), [
      '[A1AddonHub Session Check]\n- ForageSim (1 hub update(s)): A1UI(+1)',
    ])
  })
})

describe('host-session-hooks runner and HTTP endpoint', () => {
  test('executes SessionStart hooks with stdin payload, deduplicates commands, and fails open on errors', async () => {
    const calls: Array<{ command: string; cwd: string; stdinPayload: any; timeoutMs: number }> = []
    const wsHooksPath = 'C:/Godot/AISpace/.agents/hooks.json'
    const globalHooksPath = 'C:/AICore/global/hooks.json'

    const mockFs = {
      existsSync: (p: string) => p === wsHooksPath || p === globalHooksPath,
      readFileSync: (p: string) => {
        if (p === wsHooksPath) {
          return JSON.stringify({
            'a1addons-session-check': {
              SessionStart: [
                { type: 'command', command: 'python a1addons.py session-hook', timeout: 8 },
              ],
            },
            'failing-hook': {
              SessionStart: [
                { type: 'command', command: 'python broken.py', timeout: 3 },
              ],
            },
          })
        }
        return JSON.stringify({
          dup: {
            SessionStart: [
              { type: 'command', command: 'python a1addons.py session-hook', timeout: 8 },
            ],
          },
        })
      },
    }

    const res = await runSessionStartHooks(
      { directory: '/home/developer/projects/AISpace', lastUserInput: '帮我修一下 ForageSim 背包' },
      {
        fs: mockFs,
        workspaceHooksPath: wsHooksPath,
        globalHooksPath,
        executeHookCommand: async (args: any) => {
          calls.push(args)
          if (args.command.includes('broken.py')) {
            return { ok: false, stdout: '', error: 'exit code 1' }
          }
          return {
            ok: true,
            stdout: JSON.stringify({
              injectSteps: [
                { systemMessage: { systemMessage: '[A1AddonHub Session Check]\n- ForageSim: 1 update' } },
              ],
            }),
          }
        },
      },
    )

    assert.equal(res.ok, true)
    assert.equal(res.workspace, 'C:/Godot/AISpace')
    assert.equal(calls.length, 2)
    assert.equal(calls[0].cwd, 'C:/Godot/AISpace')
    assert.deepEqual(calls[0].stdinPayload, {
      cwd: 'C:/Godot/AISpace',
      workspacePaths: ['C:/Godot/AISpace'],
      lastUserInput: '帮我修一下 ForageSim 背包',
    })
    assert.deepEqual(res.messages, ['[A1AddonHub Session Check]\n- ForageSim: 1 update'])
    assert.equal(res.hooks.length, 2)
    assert.equal(res.hooks[0].ok, true)
    assert.equal(res.hooks[1].ok, false)
  })

  test('returns zero messages cleanly when workspace has no SessionStart hooks', async () => {
    const res = await runSessionStartHooks(
      { directory: 'C:/APISpace', lastUserInput: 'hi' },
      {
        fs: {
          existsSync: () => true,
          readFileSync: () => JSON.stringify({ safety: { PreToolUse: [] } }),
        },
        executeHookCommand: async () => {
          throw new Error('should not execute any command')
        },
      },
    )
    assert.equal(res.ok, true)
    assert.deepEqual(res.messages, [])
    assert.deepEqual(res.hooks, [])
  })

  test('POST /api/session-start-hooks rejects unlisted workspaces with 400 and GET with 405', async () => {
    const getRes = await makeMockReqRes('GET', '/api/session-start-hooks')
    assert.equal(getRes.handled, true)
    assert.equal(getRes.statusCode, 405)

    const badRes = await makeMockReqRes('POST', '/api/session-start-hooks', {
      directory: 'C:/Windows/System32',
      lastUserInput: 'probe',
    })
    assert.equal(badRes.handled, true)
    assert.equal(badRes.statusCode, 400)
    assert.equal(badRes.json?.ok, false)

    const apiSpaceRes = await makeMockReqRes('POST', '/api/session-start-hooks', {
      directory: 'C:/APISpace',
      lastUserInput: 'hello',
    })
    assert.equal(apiSpaceRes.handled, true)
    assert.equal(apiSpaceRes.statusCode, 200)
    assert.equal(apiSpaceRes.json?.ok, true)
    assert.deepEqual(apiSpaceRes.json?.messages, [])
  })
})
