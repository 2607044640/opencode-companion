import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import type { FilePart, Message, Project, Session, TextPart } from './types/opencode'
import {
  createImageAttachment,
  normalizePromptAttachments,
} from './utils/prompt-attachments'
import {
  buildOptimisticMessage,
  buildPromptParts,
  reconcileHistoryWithOptimistic,
} from './utils/prompt-parts'
import {
  clearCopiedUserInputMemory,
  matchCopiedUserInput,
  mergePastedUserInputAttachments,
  recordCopiedUserInput,
} from './utils/copied-user-input'
import { extractDraftFromMessage } from './utils/draft'
import { createPastedAttachment } from './utils/pasted-snippets'
import { createQuoteAttachment, QUOTE_MIME } from './utils/quote'
import {
  createQueuedMessage,
  loadPersistedQueue,
  savePersistedQueue,
} from './utils/message-queue'
import {
  applySessionUpdate,
  dedupeSessionsById,
  selectSearchCorpus,
  upsertSessionFront,
} from './utils/session-workspace'

function createMemoryStorage(): Storage {
  const store = new Map<string, string>()
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value)
    },
    removeItem: (key) => {
      store.delete(key)
    },
    clear: () => {
      store.clear()
    },
    key: (index) => Array.from(store.keys())[index] ?? null,
    get length() {
      return store.size
    },
  }
}

function makeSession(partial: Partial<Session> & Pick<Session, 'id'>): Session {
  return {
    slug: partial.id,
    projectID: 'proj_api',
    directory: 'C:/APISpace',
    title: 'Untitled',
    agent: 'build',
    model: { id: 'gpt-6.1-sol', providerID: 'obsidian' },
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    cost: 0,
    time: { created: 1000, updated: 1000 },
    ...partial,
  }
}

describe('Daily high-frequency companion workflow regressions', () => {
  beforeEach(() => {
    clearCopiedUserInputMemory()
  })

  it('Workflow 1: attach 2 identical images -> delete 1 via × -> send & reconcile cleanly without Turn 2 leak', () => {
    const img1 = createImageAttachment({
      name: 'image.png',
      mime: 'image/png',
      url: 'data:image/png;base64,IDENTICAL',
    })
    const img2 = createImageAttachment({
      name: 'image.png',
      mime: 'image/png',
      url: 'data:image/png;base64,IDENTICAL',
    })
    assert.notEqual(img1.id, img2.id)

    // Simulate clicking × on the first identical thumbnail
    const afterRemoveOne = [img1, img2].filter((a) => a.id !== img1.id)
    assert.equal(afterRemoveOne.length, 1)
    assert.equal(afterRemoveOne[0].id, img2.id)

    // Wire assembly + double-assembly idempotency
    const parts = buildPromptParts('Check this screenshot', afterRemoveOne)
    assert.equal(parts.filter((p) => p.type === 'file').length, 1)
    const idempotent = buildPromptParts(parts, afterRemoveOne)
    assert.equal(idempotent.filter((p) => p.type === 'file').length, 1)

    // Optimistic message -> backend history catchup without leaking into next text-only turn
    const turn1Opt = buildOptimisticMessage({
      sessionId: 'ses_w1',
      text: 'Check this screenshot',
      attachments: afterRemoveOne,
    })
    const turn2Opt = buildOptimisticMessage({
      sessionId: 'ses_w1',
      text: 'Follow-up text only',
    })
    const backendHistory: Message[] = [
      {
        info: { id: 'msg_u1', sessionID: 'ses_w1', role: 'user', time: { created: 100 } },
        parts: [
          {
            id: 'p_t1',
            sessionID: 'ses_w1',
            messageID: 'msg_u1',
            type: 'text',
            text: 'Check this screenshot',
          },
        ],
      },
      {
        info: { id: 'msg_u2', sessionID: 'ses_w1', role: 'user', time: { created: 200 } },
        parts: [
          {
            id: 'p_t2',
            sessionID: 'ses_w1',
            messageID: 'msg_u2',
            type: 'text',
            text: 'Follow-up text only',
          },
        ],
      },
    ]

    const reconciled = reconcileHistoryWithOptimistic(backendHistory, [turn1Opt, turn2Opt])
    assert.equal(reconciled[0].parts.filter((p) => p.type === 'file').length, 1)
    assert.equal(reconciled[1].parts.filter((p) => p.type === 'file').length, 0)
  })

  it('Workflow 2: copy message with 2 identical images + p1 -> paste restore -> queue persist round-trip -> delete 1 image', () => {
    const p1 = createPastedAttachment('const x = 42\nconsole.log(x)', [], 'p1')
    const url = 'data:image/png;base64,DUPLICATE_IMG'
    const displayText = 'Compare [Here, user inserted p1 text] and both images'
    const sentParts = buildPromptParts(displayText, [
      p1,
      createImageAttachment({ name: 'image.png', mime: 'image/png', url }),
      createImageAttachment({ name: 'image.png', mime: 'image/png', url }),
    ])
    const serializedText = (sentParts.find((p) => p.type === 'text') as { text: string }).text
    const msg: Message = {
      info: { id: 'msg_copy', sessionID: 'ses_w2', role: 'user', time: { created: 100 } },
      parts: [
        { id: '', sessionID: 'ses_w2', messageID: 'msg_copy', type: 'file', mime: 'image/png', filename: 'image.png', url } as FilePart,
        { id: '', sessionID: 'ses_w2', messageID: 'msg_copy', type: 'file', mime: 'image/png', filename: 'image.png', url } as FilePart,
        { id: 't1', sessionID: 'ses_w2', messageID: 'msg_copy', type: 'text', text: serializedText } as TextPart,
      ],
    }

    recordCopiedUserInput({
      message: msg,
      displayText,
      fullText: serializedText,
      copiedText: displayText,
    })

    const matched = matchCopiedUserInput(displayText, [msg])
    assert.ok(matched)
    const merged = mergePastedUserInputAttachments(matched.attachments, [], matched.text)
    const pastedImages = merged.attachments.filter((a) => a.kind === 'image')
    assert.equal(pastedImages.length, 2)
    assert.notEqual(pastedImages[0].id, pastedImages[1].id)

    // Persist queued message across reload and confirm both identical images retain distinct IDs
    const storage = createMemoryStorage()
    const queued = createQueuedMessage(merged.text, { attachments: merged.attachments }, 10)
    savePersistedQueue(storage, { ses_w2: [queued] })
    const restoredQueue = loadPersistedQueue(storage)
    const restoredAtts = normalizePromptAttachments(restoredQueue.ses_w2[0].options?.attachments)
    assert.equal(restoredAtts.length, 2)
    assert.notEqual(restoredAtts[0].id, restoredAtts[1].id)

    // Clicking × on one restored queued image deletes only that one
    const remaining = restoredAtts.filter((a) => a.id !== restoredAtts[0].id)
    assert.equal(remaining.length, 1)
  })

  it('Workflow 3: revert message containing @[Quote] + p1 + 2 identical images restores clean composer draft without raw XML', () => {
    const p1 = createPastedAttachment('stack trace line 1\nstack trace line 2', [], 'p1')
    const quote = createQuoteAttachment('selected passage from assistant', [p1], 'Quote')
    const url = 'data:image/png;base64,REVERT_IMG'
    const originalPrompt = 'Look at @[Quote] and [Here, user inserted p1 text]'
    const wireParts = buildPromptParts(originalPrompt, [
      p1,
      quote,
      createImageAttachment({ name: 'shot.png', mime: 'image/png', url }),
      createImageAttachment({ name: 'shot.png', mime: 'image/png', url }),
    ])

    const committedMsg: Message = {
      info: { id: 'msg_rev', sessionID: 'ses_w3', role: 'user', time: { created: 100 } },
      parts: wireParts.map((part, idx) =>
        part.type === 'file'
          ? ({
              id: '',
              sessionID: 'ses_w3',
              messageID: 'msg_rev',
              type: 'file',
              mime: (part as any).mime,
              filename: (part as any).filename,
              url: (part as any).url,
            } as FilePart)
          : ({
              id: `txt_${idx}`,
              sessionID: 'ses_w3',
              messageID: 'msg_rev',
              type: 'text',
              text: (part as any).text,
            } as TextPart)
      ),
    }

    const restoredDraft = extractDraftFromMessage(committedMsg)
    assert.equal(restoredDraft.text, originalPrompt)
    assert.ok(!restoredDraft.text.includes('<quote_content'))
    assert.ok(!restoredDraft.text.includes('<pasted_content'))
    assert.equal(restoredDraft.attachments.length, 4)
    assert.equal(new Set(restoredDraft.attachments.map((a) => a.id)).size, 4)

    const restoredQuote = restoredDraft.attachments.find((a) => a.kind === 'quote')
    assert.ok(restoredQuote)
    assert.equal(restoredQuote.mime, QUOTE_MIME)
    assert.equal(restoredQuote.content, 'selected passage from assistant')

    // Re-sending the restored draft produces the same 2 file parts + serialized text part
    const resentParts = buildPromptParts(restoredDraft.text, restoredDraft.attachments)
    assert.equal(resentParts.filter((p) => p.type === 'file').length, 2)
    const resentText = (resentParts.find((p) => p.type === 'text') as { text: string }).text
    assert.ok(resentText.includes('<quote_content'))
    assert.ok(resentText.includes('<pasted_content'))
  })

  it('Workflow 4: createNewSession + SSE session.created race + partial session.updated leaves strictly 1 row in Ctrl+K', () => {
    const existing = makeSession({ id: 'ses_old', title: 'Previous work' })
    const sseCreated = makeSession({ id: 'ses_new', title: 'New session', directory: '' })
    const apiCreated = makeSession({ id: 'ses_new', title: 'First prompt title', directory: 'C:/APISpace' })

    // SSE arrives first, then POST /session response arrives
    const afterSse = upsertSessionFront([existing], sseCreated)
    const afterApi = upsertSessionFront(afterSse, apiCreated)
    assert.deepEqual(afterApi.map((s) => s.id), ['ses_new', 'ses_old'])
    assert.equal(afterApi[0].directory, 'C:/APISpace')

    // Partial SSE session.updated arrives with only title + updated timestamp
    const partialNormalized = makeSession({
      id: 'ses_new',
      title: 'Refined title',
      directory: '',
      agent: 'Default Agent',
      model: { id: '', providerID: '' },
      time: { created: 0, updated: 5000 },
    })
    const afterUpdate = applySessionUpdate(afterApi, partialNormalized, {
      id: 'ses_new',
      title: 'Refined title',
      time: { updated: 5000 },
    })

    const projects: Project[] = [
      { id: 'proj_api', worktree: 'C:/APISpace', name: 'APISpace', time: { created: 1, updated: 1 } },
    ]
    const ctrlKCorpus = selectSearchCorpus(
      dedupeSessionsById(afterUpdate),
      '',
      projects[0].id,
      (s) => s.projectID === projects[0].id
    )
    assert.deepEqual(ctrlKCorpus.map((s) => s.id), ['ses_new', 'ses_old'])
    assert.equal(ctrlKCorpus[0].title, 'Refined title')
    assert.equal(ctrlKCorpus[0].directory, 'C:/APISpace')
    assert.equal(ctrlKCorpus[0].agent, 'build')
  })
})
