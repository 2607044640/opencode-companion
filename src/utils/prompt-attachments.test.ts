import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { Message, PromptAttachment } from '../types/opencode'
import {
  createImageAttachment,
  extractUserMessageDraft,
  normalizePromptAttachments,
} from './prompt-attachments'
import { QUOTE_MIME, serializePromptWithQuotes } from './quote'
import { serializePromptWithPastedSnippets, createPastedAttachment } from './pasted-snippets'

describe('prompt-attachments SSOT utilities', () => {
  it('createImageAttachment sets distinct ids and kind=image for image mimes', () => {
    const a = createImageAttachment({ name: 'image.png', mime: 'image/png', url: 'data:image/png;base64,same' })
    const b = createImageAttachment({ name: 'image.png', mime: 'image/png', url: 'data:image/png;base64,same' })
    assert.ok(a.id)
    assert.ok(b.id)
    assert.notEqual(a.id, b.id)
    assert.equal(a.kind, 'image')
    assert.equal(b.kind, 'image')
  })

  it('normalizePromptAttachments assigns distinct ids to missing or colliding ids while preserving valid ones', () => {
    const input: PromptAttachment[] = [
      { id: 'keep_1', name: 'a.png', mime: 'image/png', url: 'data:image/png;base64,a' },
      { name: 'b.png', mime: 'image/png', url: 'data:image/png;base64,b' },
      { id: 'keep_1', name: 'c.png', mime: 'image/png', url: 'data:image/png;base64,c' },
    ]
    const normalized = normalizePromptAttachments(input)
    assert.equal(normalized.length, 3)
    assert.equal(normalized[0], input[0]) // unchanged reference when already valid
    assert.ok(normalized[1].id)
    assert.ok(normalized[2].id)
    assert.equal(new Set(normalized.map((a) => a.id)).size, 3)
  })

  it('extractUserMessageDraft restores pasted snippets, quotes (with QUOTE_MIME), and duplicate images cleanly', () => {
    const p1 = createPastedAttachment('line 1\nline 2', [], 'p1')
    const quoteAtt: PromptAttachment = {
      id: 'q1',
      kind: 'quote',
      pastedId: 'Quote',
      name: 'Quote',
      mime: QUOTE_MIME,
      url: '',
      content: 'quoted passage',
    }
    const withPasted = serializePromptWithPastedSnippets('Check @[Quote] and [Here, user inserted p1 text]', [p1])
    const serialized = serializePromptWithQuotes(withPasted, [quoteAtt])

    const msg: Message = {
      info: { id: 'msg_full', sessionID: 'ses_1', role: 'user', time: { created: Date.now() } },
      parts: [
        {
          id: 'dup_id',
          sessionID: 'ses_1',
          messageID: 'msg_full',
          type: 'file',
          mime: 'image/png',
          filename: 'image.png',
          url: 'data:image/png;base64,same',
        },
        {
          id: 'dup_id',
          sessionID: 'ses_1',
          messageID: 'msg_full',
          type: 'file',
          mime: 'image/png',
          filename: 'image.png',
          url: 'data:image/png;base64,same',
        },
        {
          id: 'txt_1',
          sessionID: 'ses_1',
          messageID: 'msg_full',
          type: 'text',
          text: serialized,
        },
      ],
    }

    const draft = extractUserMessageDraft(msg)
    assert.equal(draft.text, 'Check @[Quote] and [Here, user inserted p1 text]')
    assert.equal(draft.attachments.length, 4)
    assert.equal(new Set(draft.attachments.map((a) => a.id)).size, 4)
    assert.equal(draft.imageAttachments.length, 2)
    assert.equal(draft.pastedAttachments.length, 1)
    assert.equal(draft.quoteAttachments.length, 1)
    assert.equal(draft.quoteAttachments[0].mime, QUOTE_MIME)
    assert.equal(draft.quoteAttachments[0].content, 'quoted passage')
  })
})
