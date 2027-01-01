export interface SessionStartHookPayload {
  readonly ok?: boolean
  readonly messages?: readonly string[]
}

export interface RunSessionStartHooksOptions {
  readonly sessionID: string
  readonly directory?: string
  readonly lastUserInput?: string
  readonly injectSynthetic: (sessionID: string, text: string) => Promise<void>
  readonly fetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

export interface RunSessionStartHooksResult {
  readonly injected: boolean
  readonly count: number
}

const DEFAULT_HOOK_FETCH_TIMEOUT_MS = 12_000

/**
 * Execute workspace SessionStart hooks via the Companion host bridge once per
 * newly created session, silently injecting any returned system messages into
 * the V2 session context (`resume: false`) before the user's opening prompt.
 *
 * Strictly fail-open: never throws or blocks the user's opening message.
 */
export async function runAndInjectSessionStartHooks(
  options: RunSessionStartHooksOptions,
): Promise<RunSessionStartHooksResult> {
  const {
    sessionID,
    directory,
    lastUserInput = '',
    injectSynthetic,
    fetchImpl = typeof fetch === 'function' ? fetch : undefined,
    timeoutMs = DEFAULT_HOOK_FETCH_TIMEOUT_MS,
  } = options

  if (!sessionID || !directory || !fetchImpl) {
    return { injected: false, count: 0 }
  }

  try {
    const res = await fetchImpl('/api/session-start-hooks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ directory, lastUserInput }),
      signal:
        typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(timeoutMs)
          : undefined,
    })

    if (!res.ok) {
      return { injected: false, count: 0 }
    }

    const data = (await res.json().catch(() => null)) as SessionStartHookPayload | null
    const rawMessages = Array.isArray(data?.messages) ? data.messages : []
    const messages = rawMessages
      .filter((m): m is string => typeof m === 'string')
      .map((m) => m.trim())
      .filter((m) => m.length > 0)

    if (messages.length === 0) {
      return { injected: false, count: 0 }
    }

    await injectSynthetic(sessionID, messages.join('\n\n'))
    return { injected: true, count: messages.length }
  } catch (err) {
    console.warn('[SessionStartHooks] non-blocking error:', err)
    return { injected: false, count: 0 }
  }
}

/**
 * Bug 1 root-cause guarantee: sends the opening user prompt immediately without waiting
 * on workspace SessionStart hooks (such as AISpace a1addons), firing hooks strictly
 * out-of-band with a bounded timeout so slow hooks can never freeze the first send.
 */
export async function dispatchFirstPromptWithNonBlockingHooks(options: {
  readonly sessionID: string
  readonly directory?: string
  readonly lastUserInput?: string
  readonly sendOpeningPrompt: () => Promise<boolean>
  readonly injectSynthetic: (sessionID: string, text: string) => Promise<void>
  readonly fetchImpl?: typeof fetch
  readonly hookTimeoutMs?: number
}): Promise<{ readonly sent: boolean; readonly hooksPromise: Promise<RunSessionStartHooksResult> }> {
  const sent = await options.sendOpeningPrompt()
  const hooksPromise = runAndInjectSessionStartHooks({
    sessionID: options.sessionID,
    directory: options.directory,
    lastUserInput: options.lastUserInput,
    injectSynthetic: options.injectSynthetic,
    fetchImpl: options.fetchImpl,
    timeoutMs: options.hookTimeoutMs ?? 8_000,
  })
  return { sent, hooksPromise }
}
