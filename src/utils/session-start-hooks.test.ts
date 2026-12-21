import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { runAndInjectSessionStartHooks } from './session-start-hooks'

describe('runAndInjectSessionStartHooks', () => {
  test('skips synthetic injection (0 calls) when host returns empty messages', async () => {
    const injected: Array<{ sessionID: string; text: string }> = []
    let fetchedBody: any = null

    const result = await runAndInjectSessionStartHooks({
      sessionID: 'ses_new_1',
      directory: '/home/developer/projects/AISpace',
      lastUserInput: 'hello ForageSim',
      injectSynthetic: async (sessionID, text) => {
        injected.push({ sessionID, text })
      },
      fetchImpl: (async (_url: any, init: any) => {
        fetchedBody = JSON.parse(String(init?.body || '{}'))
        return new Response(JSON.stringify({ ok: true, messages: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }) as typeof fetch,
    })

    assert.deepEqual(result, { injected: false, count: 0 })
    assert.deepEqual(fetchedBody, {
      directory: '/home/developer/projects/AISpace',
      lastUserInput: 'hello ForageSim',
    })
    assert.equal(injected.length, 0)
  })

  test('injects joined system messages once via injectSynthetic when updates exist', async () => {
    const injected: Array<{ sessionID: string; text: string }> = []

    const result = await runAndInjectSessionStartHooks({
      sessionID: 'ses_new_2',
      directory: 'C:/Godot/AISpace',
      lastUserInput: 'check addons',
      injectSynthetic: async (sessionID, text) => {
        injected.push({ sessionID, text })
      },
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            ok: true,
            messages: ['  [A1AddonHub Session Check]\n- ForageSim: A1UI(+1)  ', '', 'Second notice'],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch,
    })

    assert.deepEqual(result, { injected: true, count: 2 })
    assert.deepEqual(injected, [
      {
        sessionID: 'ses_new_2',
        text: '[A1AddonHub Session Check]\n- ForageSim: A1UI(+1)\n\nSecond notice',
      },
    ])
  })

  test('fails open cleanly on network failure, non-200 response, or missing session/directory', async () => {
    const noDir = await runAndInjectSessionStartHooks({
      sessionID: 'ses_new_3',
      directory: '',
      injectSynthetic: async () => {
        throw new Error('should not call')
      },
    })
    assert.deepEqual(noDir, { injected: false, count: 0 })

    const errRes = await runAndInjectSessionStartHooks({
      sessionID: 'ses_new_4',
      directory: 'C:/Godot/AISpace',
      injectSynthetic: async () => {
        throw new Error('should not call')
      },
      fetchImpl: (async () => {
        throw new Error('ECONNREFUSED')
      }) as typeof fetch,
    })
    assert.deepEqual(errRes, { injected: false, count: 0 })

    const badStatus = await runAndInjectSessionStartHooks({
      sessionID: 'ses_new_5',
      directory: 'C:/Godot/AISpace',
      injectSynthetic: async () => {
        throw new Error('should not call')
      },
      fetchImpl: (async () => new Response('error', { status: 500 })) as typeof fetch,
    })
    assert.deepEqual(badStatus, { injected: false, count: 0 })
  })
})
