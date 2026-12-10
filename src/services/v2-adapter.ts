import type {
  DaemonConfig,
  Message,
  MessageInfo,
  MessagePart,
  MessagePartInput,
  Project,
  ProviderInfo,
  ProviderModelInfo,
} from '../types/opencode'
import { PROMOTED_SIDE_QUESTION_SEED_PREFIX } from '../utils/side-question-helpers'

export interface TranslatedSseEvent {
  type: string
  properties: any
}

// OpenCode V2 persists internal daemon ledger entries (compaction handoff summaries,
// instruction/skill-change notices, skill activations, restart/control markers) inside
// the session message stream; skip them so they never leak as user-visible bubbles.
const SKIPPED_V2_MESSAGE_TYPES = new Set([
  'idle',
  'agent-switched',
  'model-switched',
  'location-switched',
  'instructions-updated',
  'step-checkpoint',
  'compaction',
  'system',
  'skill',
])

function formatInlineDataUrl(raw: unknown, mime: unknown): string {
  const val = typeof raw === 'string' ? raw : ''
  if (!val) return ''
  if (
    val.startsWith('data:') ||
    val.startsWith('http://') ||
    val.startsWith('https://') ||
    val.startsWith('file:') ||
    val.startsWith('blob:')
  ) {
    return val
  }
  const resolvedMime = String(mime || 'application/octet-stream')
  return `data:${resolvedMime};base64,${val}`
}

function extractShellOutputText(output: unknown): string {
  if (typeof output === 'string') return output
  if (output && typeof output === 'object' && typeof (output as { output?: unknown }).output === 'string') {
    return String((output as { output: string }).output)
  }
  return ''
}

export function unwrapDataEnvelope<T = any>(raw: unknown): T {
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && 'data' in raw) {
    return (raw as { data: T }).data
  }
  return raw as T
}

export function isHtmlText(text: string): boolean {
  const trimmed = String(text || '').trimStart().toLowerCase()
  return trimmed.startsWith('<!doctype html') || trimmed.startsWith('<html')
}

export function normalizeV2Project(raw: any): Project {
  if (!raw || typeof raw !== 'object') {
    return {
      id: 'unknown',
      worktree: '',
      time: { created: 0, updated: 0 },
    }
  }
  const worktree = String(raw.worktree || raw.canonical || '')
  return {
    ...raw,
    id: String(raw.id || 'unknown'),
    worktree,
    name: raw.name ? String(raw.name) : undefined,
    vcs: raw.vcs ? String(raw.vcs) : undefined,
    icon: raw.icon && typeof raw.icon === 'object' ? { color: raw.icon.color } : undefined,
    time: {
      created: Number(raw.time?.created || 0),
      updated: Number(raw.time?.updated || raw.time?.created || 0),
    },
  }
}

export function normalizeV2Error(err: any): MessageInfo['error'] | undefined {
  if (!err || typeof err !== 'object') return undefined
  const name = String(err.name || err.type || 'Error')
  const message = err.message ? String(err.message) : undefined
  const statusCode =
    err.statusCode !== undefined
      ? Number(err.statusCode)
      : err.status !== undefined
        ? Number(err.status)
        : undefined
  const data: Record<string, any> =
    err.data && typeof err.data === 'object' ? { ...err.data } : {}
  if (err.response?.body && data.responseBody === undefined) {
    data.responseBody = err.response.body
  }
  if (err.retryAfterMs !== undefined && data.retryAfterMs === undefined) {
    data.retryAfterMs = err.retryAfterMs
  }
  if (message && data.message === undefined) {
    data.message = message
  }
  return {
    name,
    message,
    statusCode,
    data,
  }
}

export function extractV2ToolOutput(content: any): string | undefined {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return undefined
  const texts: string[] = []
  for (const item of content) {
    if (!item || typeof item !== 'object') continue
    if (item.type === 'text' && typeof item.text === 'string') {
      texts.push(item.text)
    } else if (item.type === 'file' && item.uri) {
      texts.push(`[file: ${item.name || item.uri}]`)
    }
  }
  return texts.length > 0 ? texts.join('\n') : undefined
}

function mapV2ToolStatus(status: unknown): 'pending' | 'running' | 'completed' | 'error' {
  switch (status) {
    case 'running':
      return 'running'
    case 'completed':
    case 'success':
      return 'completed'
    case 'error':
    case 'failed':
      return 'error'
    default:
      return 'pending'
  }
}

export function normalizeV2Message(raw: any, sessionIDFallback = ''): Message | null {
  if (!raw || typeof raw !== 'object') return null

  // Already V1 { info, parts } envelope
  if (raw.info && typeof raw.info === 'object' && Array.isArray(raw.parts)) {
    return raw as Message
  }

  const msgType = String(raw.type || raw.role || '')
  if (SKIPPED_V2_MESSAGE_TYPES.has(msgType)) {
    return null
  }

  const id = String(raw.id || `msg_${Date.now()}`)
  const sessionID = String(raw.sessionID || sessionIDFallback || '')
  const created = Number(raw.time?.created || raw.created || Date.now())
  const completed = raw.time?.completed ? Number(raw.time.completed) : undefined

  switch (msgType) {
    case 'user': {
      const parts: MessagePart[] = []
      if (Array.isArray(raw.files)) {
        raw.files.forEach((f: any, idx: number) => {
          if (!f || typeof f !== 'object') return
          const mime = String(f.mime || 'application/octet-stream')
          const url =
            f.source?.type === 'uri' && f.source?.uri
              ? String(f.source.uri)
              : f.source?.type === 'inline'
                ? formatInlineDataUrl(f.data || f.uri, mime)
                : f.data
                  ? formatInlineDataUrl(f.data, mime)
                  : String(f.uri || '')
          parts.push({
            id: `${id}_file_${idx}`,
            sessionID,
            messageID: id,
            type: 'file',
            mime,
            filename: f.name ? String(f.name) : undefined,
            url,
          } as MessagePart)
        })
      }
      const text = typeof raw.text === 'string' ? raw.text : ''
      if (text || parts.length === 0) {
        parts.push({
          id: `${id}_txt_0`,
          sessionID,
          messageID: id,
          type: 'text',
          text,
        } as MessagePart)
      }

      return {
        info: {
          id,
          sessionID,
          role: 'user',
          time: { created },
          ...(raw.metadata && typeof raw.metadata === 'object' ? { metadata: raw.metadata } : {}),
        } as MessageInfo,
        parts,
      }
    }

    case 'shell': {
      const outputParts: string[] = []
      if (raw.command) outputParts.push(`$ ${raw.command}`)
      const shellText = extractShellOutputText(raw.output)
      if (shellText) outputParts.push(shellText)
      return {
        info: {
          id,
          sessionID,
          role: 'assistant',
          finish: raw.finish ? String(raw.finish) : 'stop',
          time: { created, completed: completed || created },
        },
        parts: [
          {
            id: `${id}_shell_0`,
            sessionID,
            messageID: id,
            type: 'text',
            text: outputParts.join('\n'),
          } as MessagePart,
        ],
      }
    }

    case 'synthetic': {
      const text =
        typeof raw.text === 'string'
          ? raw.text
          : extractV2ToolOutput(raw.content) || ''
      if (!text.trimStart().startsWith(PROMOTED_SIDE_QUESTION_SEED_PREFIX)) {
        return null
      }
      return {
        info: {
          id,
          sessionID,
          role: 'user',
          time: { created },
          ...(raw.metadata && typeof raw.metadata === 'object' ? { metadata: raw.metadata } : {}),
        } as MessageInfo,
        parts: [
          {
            id: `${id}_txt_0`,
            sessionID,
            messageID: id,
            type: 'text',
            text,
          } as MessagePart,
        ],
      }
    }

    case 'assistant': {
      const modelID = raw.model?.id || raw.model?.modelID || raw.modelID
      const providerID = raw.model?.providerID || raw.providerID
      const usage = raw.tokens || raw.usage
      const content = Array.isArray(raw.content) ? raw.content : []
      const parts: MessagePart[] = []
      let txtOrd = 0
      let rsnOrd = 0
      let toolOrd = 0

      for (const item of content) {
        if (!item || typeof item !== 'object') continue
        if (item.type === 'text') {
          parts.push({
            id: String(item.id || `${id}_txt_${txtOrd++}`),
            sessionID,
            messageID: id,
            type: 'text',
            text: String(item.text || ''),
          } as MessagePart)
        } else if (item.type === 'reasoning') {
          parts.push({
            id: String(item.id || `${id}_rsn_${rsnOrd++}`),
            sessionID,
            messageID: id,
            type: 'reasoning',
            text: String(item.text || ''),
            ...(item.time && typeof item.time === 'object'
              ? {
                  time: {
                    start: item.time.created ? Number(item.time.created) : undefined,
                    end: item.time.completed ? Number(item.time.completed) : undefined,
                  },
                }
              : {}),
          } as MessagePart)
        } else if (item.type === 'tool') {
          const stateRaw = item.state && typeof item.state === 'object' ? item.state : {}
          const parsedInput =
            stateRaw.input && typeof stateRaw.input === 'object' && !Array.isArray(stateRaw.input)
              ? stateRaw.input
              : {}
          const output =
            typeof stateRaw.output === 'string'
              ? stateRaw.output
              : stateRaw.output !== undefined
                ? extractShellOutputText(stateRaw.output) || String(stateRaw.output)
                : extractV2ToolOutput(stateRaw.content)
          const errText =
            stateRaw.error && typeof stateRaw.error === 'object'
              ? String(stateRaw.error.message || JSON.stringify(stateRaw.error))
              : stateRaw.error !== undefined
                ? String(stateRaw.error)
                : undefined
          const toolTime = item.time && typeof item.time === 'object'
            ? item.time
            : stateRaw.time && typeof stateRaw.time === 'object'
              ? stateRaw.time
              : undefined
          const title = stateRaw.title || stateRaw.metadata?.title

          parts.push({
            id: String(item.id || `${id}_tool_${toolOrd++}`),
            callID: item.id ? String(item.id) : undefined,
            sessionID,
            messageID: id,
            type: 'tool',
            tool: String(item.name || item.tool || ''),
            state: {
              status: mapV2ToolStatus(stateRaw.status),
              input: parsedInput,
              ...(title ? { title: String(title) } : {}),
              ...(output !== undefined ? { output } : {}),
              ...(errText !== undefined ? { error: errText } : {}),
              ...(stateRaw.metadata ? { metadata: stateRaw.metadata } : {}),
              ...(toolTime
                ? {
                    time: {
                      start: Number(toolTime.start ?? toolTime.created ?? created),
                      ...(toolTime.end ?? toolTime.completed
                        ? { end: Number(toolTime.end ?? toolTime.completed) }
                        : {}),
                    },
                  }
                : {}),
            },
          } as MessagePart)
        }
      }

      if (parts.length === 0 && typeof raw.text === 'string' && raw.text) {
        parts.push({
          id: `${id}_txt_0`,
          sessionID,
          messageID: id,
          type: 'text',
          text: raw.text,
        } as MessagePart)
      }

      return {
        info: {
          id,
          sessionID,
          role: 'assistant',
          time: { created, ...(completed ? { completed } : {}) },
          ...(raw.agent ? { agent: String(raw.agent) } : {}),
          ...(modelID ? { modelID: String(modelID) } : {}),
          ...(providerID ? { providerID: String(providerID) } : {}),
          ...(modelID || providerID
            ? { model: { modelID: String(modelID || ''), providerID: String(providerID || '') } }
            : {}),
          ...(usage && typeof usage === 'object'
            ? {
                tokens: {
                  input: Number(usage.input || 0),
                  output: Number(usage.output || 0),
                  reasoning: Number(usage.reasoning || 0),
                  cache: {
                    read: Number(usage.cache?.read || 0),
                    write: Number(usage.cache?.write || 0),
                  },
                },
              }
            : {}),
          ...(raw.cost !== undefined ? { cost: Number(raw.cost) } : {}),
          ...(raw.finish ? { finish: String(raw.finish) } : {}),
          ...(raw.error ? { error: normalizeV2Error(raw.error) } : {}),
        } as MessageInfo,
        parts,
      }
    }

    default:
      // Fail closed for unknown/control records (prevents phantom unfinished assistant messages)
      return null
  }
}

export function joinV2ConfigDocs(raw: unknown): DaemonConfig {
  if (!raw) return {}
  if (!Array.isArray(raw)) return raw as DaemonConfig
  const merged: Record<string, any> = {}
  for (const doc of raw) {
    const info = doc && typeof doc === 'object' ? (doc as any).info : null
    if (info && typeof info === 'object') {
      Object.assign(merged, info)
    }
  }
  return merged as DaemonConfig
}

export function joinV2ProvidersAndModels(providersRaw: any[], modelsRaw: any[]): ProviderInfo[] {
  const providersById = new Map<string, ProviderInfo>()
  for (const p of Array.isArray(providersRaw) ? providersRaw : []) {
    if (!p || typeof p !== 'object' || !p.id) continue
    const existingModels =
      p.models && typeof p.models === 'object' && !Array.isArray(p.models)
        ? { ...p.models }
        : {}
    providersById.set(String(p.id), {
      id: String(p.id),
      name: String(p.name || p.id),
      models: existingModels,
    })
  }

  for (const m of Array.isArray(modelsRaw) ? modelsRaw : []) {
    if (!m || typeof m !== 'object') continue
    const providerID = String(m.providerID || '')
    const modelID = String(m.modelID || m.id || '')
    if (!providerID || !modelID) continue
    let provider = providersById.get(providerID)
    if (!provider) {
      provider = { id: providerID, name: providerID, models: {} }
      providersById.set(providerID, provider)
    }
    const modelEntry: ProviderModelInfo & Record<string, any> = {
      id: modelID,
      providerID,
      name: String(m.name || modelID),
      ...(m.status ? { status: String(m.status) } : {}),
      ...(m.limit ? { limit: m.limit } : {}),
      ...(m.cost ? { cost: m.cost } : {}),
      ...(m.capabilities ? { capabilities: m.capabilities } : {}),
      ...(m.variants ? { variants: m.variants } : {}),
      ...(m.options ? { options: m.options } : {}),
    }
    provider.models[modelID] = modelEntry
  }

  return Array.from(providersById.values())
}

export function buildV2PromptPayload(
  parts: MessagePartInput[],
  options?: { metadata?: Record<string, unknown> }
): {
  text: string
  files?: Array<{ uri: string; source?: { type: 'inline' } | { type: 'uri'; uri: string }; name?: string }>
  metadata?: Record<string, unknown>
} {
  const texts: string[] = []
  const files: Array<{ uri: string; source?: { type: 'inline' } | { type: 'uri'; uri: string }; name?: string }> = []

  for (const p of Array.isArray(parts) ? parts : []) {
    if (!p) continue
    if (p.type === 'text' && typeof p.text === 'string') {
      texts.push(p.text)
    } else if (p.type === 'file' && typeof (p as any).url === 'string' && (p as any).url) {
      const uri = String((p as any).url)
      files.push({
        uri,
        source: uri.startsWith('data:') ? { type: 'inline' } : { type: 'uri', uri },
        ...((p as any).filename ? { name: String((p as any).filename) } : {}),
      })
    }
  }

  return {
    text: texts.join('\n'),
    ...(files.length > 0 ? { files } : {}),
    ...(options?.metadata ? { metadata: options.metadata } : {}),
  }
}

export class V2SseTranslator {
  private readonly toolNames = new Map<string, string>()
  private readonly toolInputs = new Map<string, Record<string, unknown>>()
  private readonly toolStartTimes = new Map<string, number>()
  private readonly reasoningStartTimes = new Map<string, number>()
  private readonly msgCallIds = new Map<string, Set<string>>()
  private readonly stepMeta = new Map<
    string,
    { agent?: string; model?: { id: string; providerID: string }; created?: number }
  >()
  private readonly textPartIds = new Map<string, string>()
  private readonly reasoningPartIds = new Map<string, string>()

  private partKey(msgId: string, kind: 'txt' | 'rsn', ordinal: unknown): string {
    return `${msgId}:${kind}:${Number(ordinal || 0)}`
  }

  private getTextPartId(msgId: string, ordinal: unknown): string {
    const key = this.partKey(msgId, 'txt', ordinal)
    let partId = this.textPartIds.get(key)
    if (!partId) {
      partId = `${msgId}_txt_${Number(ordinal || 0)}`
      this.textPartIds.set(key, partId)
    }
    return partId
  }

  private getReasoningPartId(msgId: string, ordinal: unknown): string {
    const key = this.partKey(msgId, 'rsn', ordinal)
    let partId = this.reasoningPartIds.get(key)
    if (!partId) {
      partId = `${msgId}_rsn_${Number(ordinal || 0)}`
      this.reasoningPartIds.set(key, partId)
    }
    return partId
  }

  private recordCallForMessage(msgId: string, callId: string): void {
    if (!msgId || !callId) return
    let set = this.msgCallIds.get(msgId)
    if (!set) {
      set = new Set<string>()
      this.msgCallIds.set(msgId, set)
    }
    set.add(callId)
  }

  private cleanupMessageState(msgId: string): void {
    if (!msgId) return
    this.stepMeta.delete(msgId)
    const calls = this.msgCallIds.get(msgId)
    if (calls) {
      for (const callId of calls) {
        this.toolNames.delete(callId)
        this.toolInputs.delete(callId)
        this.toolStartTimes.delete(callId)
      }
      this.msgCallIds.delete(msgId)
    }
    const prefix = `${msgId}:`
    for (const key of this.textPartIds.keys()) {
      if (key.startsWith(prefix)) this.textPartIds.delete(key)
    }
    for (const key of this.reasoningPartIds.keys()) {
      if (key.startsWith(prefix)) {
        const partId = this.reasoningPartIds.get(key)
        if (partId) this.reasoningStartTimes.delete(partId)
        this.reasoningPartIds.delete(key)
      }
    }
  }

  private emitMsgUpdated(sessionID: string, info: Record<string, any>): TranslatedSseEvent {
    return {
      type: 'message.updated',
      properties: {
        sessionID,
        info: {
          sessionID,
          ...info,
        },
      },
    }
  }

  private emitPartUpdated(sessionID: string, part: Record<string, any>): TranslatedSseEvent {
    return {
      type: 'message.part.updated',
      properties: {
        sessionID,
        part: {
          sessionID,
          ...part,
        },
      },
    }
  }

  public reset(): void {
    this.toolNames.clear()
    this.toolInputs.clear()
    this.toolStartTimes.clear()
    this.reasoningStartTimes.clear()
    this.msgCallIds.clear()
    this.stepMeta.clear()
    this.textPartIds.clear()
    this.reasoningPartIds.clear()
  }

  public translate(frame: any): TranslatedSseEvent[] {
    if (!frame || typeof frame !== 'object' || !frame.type) return []

    // V1 frame shape { type, properties }
    if ('properties' in frame && !('data' in frame)) {
      return [{ type: String(frame.type), properties: frame.properties }]
    }

    const type = String(frame.type)
    const data = (frame.data && typeof frame.data === 'object' ? frame.data : {}) as Record<string, any>
    const created = Number(frame.created || Date.now())
    const out: TranslatedSseEvent[] = []
    const sessionID = String(data.sessionID || '')
    const msgId = String(data.assistantMessageID || data.messageID || '')

    switch (type) {
      case 'session.created': {
        if (!sessionID) return out
        out.push({
          type: 'session.created',
          properties: {
            id: sessionID,
            projectID: data.projectID || 'global',
            parentID: data.parentID,
            directory: data.location?.directory || frame.location?.directory || '',
            slug: data.slug || sessionID,
            title: data.title,
            agent: data.agent,
            model: data.model,
            metadata: data.metadata,
            time: { created, updated: created },
          },
        })
        return out
      }
      case 'session.renamed': {
        if (!sessionID) return out
        out.push({
          type: 'session.updated',
          properties: { id: sessionID, title: data.title, time: { updated: created } },
        })
        return out
      }
      case 'session.moved': {
        if (!sessionID) return out
        out.push({
          type: 'session.updated',
          properties: {
            id: sessionID,
            directory: data.location?.directory || '',
            location: data.location,
            time: { updated: created },
          },
        })
        return out
      }
      case 'session.metadata.updated': {
        if (!sessionID) return out
        out.push({
          type: 'session.updated',
          properties: { id: sessionID, metadata: data.metadata, time: { updated: created } },
        })
        return out
      }
      case 'session.agent.selected': {
        if (!sessionID) return out
        out.push({
          type: 'session.updated',
          properties: { id: sessionID, agent: data.agent, time: { updated: created } },
        })
        return out
      }
      case 'session.model.selected': {
        if (!sessionID) return out
        out.push({
          type: 'session.updated',
          properties: {
            id: sessionID,
            model: data.model
              ? {
                  id: String(data.model.id || data.model.modelID || ''),
                  providerID: String(data.model.providerID || ''),
                  ...(data.model.variant ? { variant: String(data.model.variant) } : {}),
                }
              : undefined,
            time: { updated: created },
          },
        })
        return out
      }
      case 'session.revert.staged': {
        if (!sessionID) return out
        const revert =
          data.revert && typeof data.revert === 'object'
            ? data.revert
            : data.messageID
              ? { messageID: String(data.messageID) }
              : undefined
        out.push({
          type: 'session.updated',
          properties: { id: sessionID, revert, time: { updated: created } },
        })
        return out
      }
      case 'session.revert.cleared': {
        if (!sessionID) return out
        out.push({
          type: 'session.updated',
          properties: { id: sessionID, revert: undefined, time: { updated: created } },
        })
        return out
      }
      case 'session.revert.committed': {
        if (!sessionID) return out
        const messageID = data.messageID
          ? String(data.messageID)
          : data.revert?.messageID
            ? String(data.revert.messageID)
            : undefined
        out.push({
          type: 'session.updated',
          properties: { id: sessionID, revert: undefined, time: { updated: created } },
        })
        out.push({
          type: 'session.revert.committed',
          properties: {
            sessionID,
            ...(messageID ? { messageID } : {}),
          },
        })
        return out
      }
      case 'session.deleted': {
        if (!sessionID) return out
        out.push({ type: 'session.deleted', properties: { id: sessionID, sessionID } })
        return out
      }
      case 'session.inbox.enqueued': {
        const item = data.item && typeof data.item === 'object' ? data.item : undefined
        const isUserItem = !item || item.type === 'user'
        const userMsgId = String(data.inboxID || item?.id || '')
        if (sessionID && isUserItem && userMsgId) {
          out.push(
            this.emitMsgUpdated(sessionID, {
              id: userMsgId,
              role: 'user',
              time: { created },
            })
          )
          if (typeof item?.text === 'string' && item.text.length > 0) {
            out.push(
              this.emitPartUpdated(sessionID, {
                id: `${userMsgId}_txt_0`,
                messageID: userMsgId,
                type: 'text',
                text: item.text,
              })
            )
          }
        }
        return out
      }
      case 'session.status': {
        const st = data.status && typeof data.status === 'object'
          ? {
              ...data.status,
              type: data.status.type === 'running' ? 'busy' : data.status.type,
            }
          : data.status
        out.push({ type: 'session.status', properties: { sessionID, status: st } })
        if (st?.type === 'idle') {
          out.push({ type: 'session.idle', properties: { sessionID } })
        }
        return out
      }
      case 'session.retry.scheduled': {
        out.push({
          type: 'session.status',
          properties: {
            sessionID,
            status: {
              type: 'retry',
              attempt: Number(data.attempt || 1),
              message: String(data.error?.message || data.message || 'Retrying...'),
              next: Number(data.at || data.next || created + 2000),
            },
          },
        })
        return out
      }
      case 'session.execution.started': {
        out.push({ type: 'session.status', properties: { sessionID, status: { type: 'busy' } } })
        return out
      }
      case 'session.execution.succeeded': {
        out.push({ type: 'session.status', properties: { sessionID, status: { type: 'idle' } } })
        out.push({ type: 'session.idle', properties: { sessionID } })
        return out
      }
      case 'session.execution.interrupted': {
        const rawReason = typeof data.reason === 'string' ? data.reason.trim().toLowerCase() : ''
        if (rawReason === 'superseded') {
          if (msgId) this.cleanupMessageState(msgId)
          return out
        }
        const isUser = rawReason === 'user'
        const reason = typeof data.reason === 'string' && data.reason.trim() ? data.reason.trim() : 'step interrupted'
        const errPayload = isUser
          ? {
              name: 'UserAbortError',
              message: 'User aborted',
              data: { message: 'User aborted', reason: 'user' },
            }
          : {
              name: 'Aborted',
              message: reason,
              data: { message: reason },
            }
        if (msgId) {
          const meta = this.stepMeta.get(msgId)
          out.push(
            this.emitMsgUpdated(sessionID, {
              id: msgId,
              role: 'assistant',
              finish: 'abort',
              error: errPayload,
              time: { created: meta?.created || created, completed: created },
            })
          )
          this.cleanupMessageState(msgId)
        }
        out.push({
          type: 'session.error',
          properties: {
            sessionID,
            error: errPayload,
          },
        })
        out.push({ type: 'session.status', properties: { sessionID, status: { type: 'idle' } } })
        out.push({ type: 'session.idle', properties: { sessionID } })
        return out
      }
      case 'session.execution.failed': {
        const error = normalizeV2Error(data.error)
        out.push({ type: 'session.error', properties: { sessionID, error } })
        out.push({ type: 'session.status', properties: { sessionID, status: { type: 'idle' } } })
        out.push({ type: 'session.idle', properties: { sessionID } })
        return out
      }
      case 'session.step.started': {
        if (msgId) {
          this.stepMeta.set(msgId, {
            agent: data.agent ? String(data.agent) : undefined,
            model: data.model?.id
              ? { id: String(data.model.id), providerID: String(data.model.providerID || '') }
              : undefined,
            created: Number(data.started || created),
          })
          out.push(
            this.emitMsgUpdated(sessionID, {
              id: msgId,
              role: 'assistant',
              agent: data.agent,
              modelID: data.model?.id,
              providerID: data.model?.providerID,
              model: data.model
                ? { modelID: data.model.id, providerID: data.model.providerID }
                : undefined,
              time: { created: Number(data.started || created) },
            })
          )
        }
        return out
      }
      case 'session.step.ended': {
        if (msgId) {
          const meta = this.stepMeta.get(msgId)
          out.push(
            this.emitMsgUpdated(sessionID, {
              id: msgId,
              role: 'assistant',
              ...(meta?.agent ? { agent: meta.agent } : {}),
              ...(meta?.model
                ? {
                    modelID: meta.model.id,
                    providerID: meta.model.providerID,
                    model: { modelID: meta.model.id, providerID: meta.model.providerID },
                  }
                : {}),
              finish: data.finish,
              cost: data.cost,
              tokens: data.tokens,
              time: { created: meta?.created || created, completed: created },
            })
          )
          this.cleanupMessageState(msgId)
        }
        out.push({
          type: 'session.step.ended',
          properties: { sessionID, assistantMessageID: msgId, finish: data.finish },
        })
        return out
      }
      case 'session.step.failed': {
        const error = normalizeV2Error(data.error)
        if (msgId) {
          const meta = this.stepMeta.get(msgId)
          out.push(
            this.emitMsgUpdated(sessionID, {
              id: msgId,
              role: 'assistant',
              error,
              time: { created: meta?.created || created, completed: created },
            })
          )
          this.cleanupMessageState(msgId)
        }
        return out
      }
      case 'session.usage.recorded':
      case 'session.usage.updated': {
        if (msgId) {
          out.push(
            this.emitMsgUpdated(sessionID, {
              id: msgId,
              role: 'assistant',
              tokens: data.tokens || data.usage,
              cost: data.cost,
              time: { created },
            })
          )
        } else if (sessionID) {
          out.push({
            type: 'session.updated',
            properties: {
              id: sessionID,
              tokens: data.tokens || data.usage,
              ...(data.cost !== undefined ? { cost: data.cost } : {}),
              time: { updated: created },
            },
          })
        }
        return out
      }
      case 'session.text.started': {
        if (msgId) {
          const partId = this.getTextPartId(msgId, data.ordinal)
          out.push(
            this.emitPartUpdated(sessionID, {
              id: partId,
              messageID: msgId,
              type: 'text',
              text: '',
            })
          )
        }
        return out
      }
      case 'session.text.delta': {
        if (msgId && typeof data.delta === 'string') {
          const partID = this.getTextPartId(msgId, data.ordinal)
          out.push({
            type: 'message.part.delta',
            properties: {
              sessionID,
              messageID: msgId,
              partID,
              field: 'text',
              delta: data.delta,
            },
          })
        }
        return out
      }
      case 'session.text.ended': {
        if (msgId) {
          const partId = this.getTextPartId(msgId, data.ordinal)
          out.push(
            this.emitPartUpdated(sessionID, {
              id: partId,
              messageID: msgId,
              type: 'text',
              text: typeof data.text === 'string' ? data.text : '',
            })
          )
        }
        return out
      }
      case 'session.reasoning.started': {
        if (msgId) {
          const partId = this.getReasoningPartId(msgId, data.ordinal)
          this.reasoningStartTimes.set(partId, created)
          out.push(
            this.emitPartUpdated(sessionID, {
              id: partId,
              messageID: msgId,
              type: 'reasoning',
              text: '',
              time: { start: created },
            })
          )
        }
        return out
      }
      case 'session.reasoning.delta': {
        if (msgId && typeof data.delta === 'string') {
          const partID = this.getReasoningPartId(msgId, data.ordinal)
          out.push({
            type: 'message.part.delta',
            properties: {
              sessionID,
              messageID: msgId,
              partID,
              field: 'reasoning',
              delta: data.delta,
            },
          })
        }
        return out
      }
      case 'session.reasoning.ended': {
        if (msgId) {
          const partId = this.getReasoningPartId(msgId, data.ordinal)
          const start = this.reasoningStartTimes.get(partId) || created
          out.push(
            this.emitPartUpdated(sessionID, {
              id: partId,
              messageID: msgId,
              type: 'reasoning',
              ...(typeof data.text === 'string' && data.text.length > 0 ? { text: data.text } : {}),
              time: { start, end: created },
            })
          )
        }
        return out
      }
      case 'session.tool.input.started': {
        const callId = String(data.id || '')
        const toolName = String(data.name || '')
        if (callId && toolName) {
          this.toolNames.set(callId, toolName)
        }
        if (callId) {
          this.toolStartTimes.set(callId, created)
          this.recordCallForMessage(msgId, callId)
        }
        if (msgId && callId) {
          out.push(
            this.emitPartUpdated(sessionID, {
              id: callId,
              callID: callId,
              messageID: msgId,
              type: 'tool',
              tool: toolName,
              state: { status: 'pending', input: {} },
            })
          )
        }
        return out
      }
      case 'session.tool.input.ended':
        return out
      case 'session.tool.called': {
        const callId = String(data.id || '')
        const toolName = this.toolNames.get(callId) || String(data.name || '')
        const input = data.input && typeof data.input === 'object' ? data.input : {}
        if (callId) {
          if (toolName) this.toolNames.set(callId, toolName)
          this.toolInputs.set(callId, input)
          const start = this.toolStartTimes.get(callId) ?? created
          this.toolStartTimes.set(callId, start)
          this.recordCallForMessage(msgId, callId)
        }
        if (msgId && callId) {
          const title = data.metadata?.title || data.title
          out.push(
            this.emitPartUpdated(sessionID, {
              id: callId,
              callID: callId,
              messageID: msgId,
              type: 'tool',
              tool: toolName,
              state: {
                status: 'running',
                input,
                ...(title ? { title: String(title) } : {}),
                time: { start: this.toolStartTimes.get(callId) ?? created },
              },
            })
          )
        }
        return out
      }
      case 'session.tool.progress': {
        const callId = String(data.id || '')
        const toolName = this.toolNames.get(callId) || String(data.name || '')
        const input = this.toolInputs.get(callId) || {}
        if (msgId && callId) {
          this.recordCallForMessage(msgId, callId)
          const title = data.metadata?.title || data.title
          out.push(
            this.emitPartUpdated(sessionID, {
              id: callId,
              callID: callId,
              messageID: msgId,
              type: 'tool',
              tool: toolName,
              state: {
                status: 'running',
                input,
                ...(title ? { title: String(title) } : {}),
                metadata: data.metadata,
                ...(this.toolStartTimes.has(callId)
                  ? { time: { start: this.toolStartTimes.get(callId)! } }
                  : {}),
              },
            })
          )
        }
        return out
      }
      case 'session.tool.success': {
        const callId = String(data.id || '')
        const toolName = this.toolNames.get(callId) || String(data.name || '')
        const input = this.toolInputs.get(callId) || {}
        const start = this.toolStartTimes.get(callId) ?? created
        if (msgId && callId) {
          const title = data.metadata?.title || data.title
          out.push(
            this.emitPartUpdated(sessionID, {
              id: callId,
              callID: callId,
              messageID: msgId,
              type: 'tool',
              tool: toolName,
              state: {
                status: 'completed',
                input,
                output: extractV2ToolOutput(data.content) || '',
                ...(title ? { title: String(title) } : {}),
                metadata: data.metadata,
                time: { start, end: created },
              },
            })
          )
        }
        return out
      }
      case 'session.tool.failed': {
        const callId = String(data.id || '')
        const toolName = this.toolNames.get(callId) || String(data.name || '')
        const input = this.toolInputs.get(callId) || {}
        const start = this.toolStartTimes.get(callId) ?? created
        const errMsg =
          data.error && typeof data.error === 'object'
            ? String(data.error.message || JSON.stringify(data.error))
            : String(data.error || 'Tool execution failed')
        if (msgId && callId) {
          const title = data.metadata?.title || data.title
          out.push(
            this.emitPartUpdated(sessionID, {
              id: callId,
              callID: callId,
              messageID: msgId,
              type: 'tool',
              tool: toolName,
              state: {
                status: 'error',
                input,
                error: errMsg,
                output: extractV2ToolOutput(data.content),
                ...(title ? { title: String(title) } : {}),
                metadata: data.metadata,
                time: { start, end: created },
              },
            })
          )
        }
        return out
      }
      default:
        return [{ type, properties: data }]
    }
  }
}
