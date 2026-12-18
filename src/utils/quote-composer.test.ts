import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { PromptAttachment } from '../types/opencode'
import { createQuoteAttachment } from './quote'
import { createImageAttachment } from './prompt-attachments'
import {
  buildComposerSegments,
  buildQuoteAttachmentSignature,
  computeDomOffsetFromPoint,
  deleteQuoteRangeCleanly,
  findAdjacentQuoteTagForDeletion,
  findOrphanParsedQuotes,
  findOrphanQuoteAttachments,
  formatQuoteInlinePreview,
  inlineQuoteAttachmentInText,
  pruneRemovedQuoteAttachments,
  removeQuoteTagFromText,
  serializeDomNodesToText,
  type DomNodeLike,
} from './quote-composer'

function textNode(value: string): DomNodeLike {
  return { nodeType: 3, textContent: value }
}

function elNode(
  tag: string,
  attrs: Record<string, string> = {},
  children: DomNodeLike[] = []
): DomNodeLike {
  const self: DomNodeLike = {
    nodeType: 1,
    nodeName: tag,
    textContent: null,
    childNodes: children,
    getAttribute: (name: string) => (name in attrs ? attrs[name] : null),
    contains: (other: DomNodeLike | null): boolean => {
      if (!other) return false
      if (other === self) return true
      return children.some((c) => c === other || Boolean(c.contains?.(other)))
    },
  }
  return self
}

describe('quote-composer pure utilities', () => {
  it('formats single-line inline quote previews cleanly without raw paired markdown noise', () => {
    assert.equal(formatQuoteInlinePreview('  hello\n   world\t!  '), 'hello world !')
    assert.equal(formatQuoteInlinePreview(''), '')
    assert.equal(
      formatQuoteInlinePreview('罗先生，**有可能，这个怀疑有技术依据。**前面'),
      '罗先生，有可能，这个怀疑有技术依据。前面'
    )
    assert.equal(formatQuoteInlinePreview('2 * 3 = 6'), '2 * 3 = 6')
    const long =
      '步需求（例如先对 :5173 做浏览器实测验收、提交现有改动，或者继续排查后面的其他交互细节'
    const preview = formatQuoteInlinePreview(long, 24)
    assert.ok(preview.endsWith('…'))
    assert.ok(preview.length <= 25)
  })

  it('splits composer text into text and quote segments only for active quote attachments', () => {
    const q1 = createQuoteAttachment('要切换时', [], 'Quote')
    const q2 = createQuoteAttachment('量化,', [q1], 'Quote 2')
    const img = createImageAttachment({ name: 'a.png', url: 'data:image/png;base64,AA' })
    const atts: PromptAttachment[] = [img, q1, q2]

    const segments = buildComposerSegments(
      '而是像antigravity这样的 @[Quote] 以及 @[Quote 2] 和 @[Quote 99]',
      atts
    )

    assert.equal(segments.length, 5)
    assert.deepEqual(segments[0], { type: 'text', text: '而是像antigravity这样的 ' })
    assert.equal(segments[1].type, 'quote')
    if (segments[1].type === 'quote') {
      assert.equal(segments[1].quoteId, 'Quote')
      assert.equal(segments[1].attachment.content, '要切换时')
    }
    assert.deepEqual(segments[2], { type: 'text', text: ' 以及 ' })
    assert.equal(segments[3].type, 'quote')
    if (segments[3].type === 'quote') {
      assert.equal(segments[3].quoteId, 'Quote 2')
    }
    assert.deepEqual(segments[4], { type: 'text', text: ' 和 @[Quote 99]' })
  })

  it('detects orphan quote attachments/parsed quotes and prunes deleted inline quotes', () => {
    const q1 = createQuoteAttachment('first', [], 'Quote')
    const q2 = createQuoteAttachment('second', [q1], 'Quote 2')
    const img = createImageAttachment({ name: 'shot.png', url: 'data:image/png;base64,BB' })
    const atts = [img, q1, q2]

    assert.deepEqual(findOrphanQuoteAttachments('see @[Quote]', atts), [q2])
    assert.deepEqual(findOrphanQuoteAttachments('see @[Quote] @[Quote 2]', atts), [])

    const parsed = [
      { id: 'pq1', quoteId: 'Quote', tag: '@[Quote]', content: 'first', lineCount: 1, charCount: 5 },
      {
        id: 'pq2',
        quoteId: 'Quote 2',
        tag: '@[Quote 2]',
        content: 'second',
        lineCount: 1,
        charCount: 6,
      },
    ]
    assert.deepEqual(findOrphanParsedQuotes('see @[Quote]', parsed), [parsed[1]])
    assert.deepEqual(findOrphanParsedQuotes('see @[Quote] @[Quote 2]', parsed), [])

    const pruned = pruneRemovedQuoteAttachments('see @[Quote] @[Quote 2]', 'see @[Quote 2]', atts)
    assert.deepEqual(pruned, [img, q2])

    const same = pruneRemovedQuoteAttachments('see @[Quote]', 'see @[Quote] more', [q1])
    assert.equal(same.length, 1)
  })

  it('removes a quote tag cleanly and collapses redundant spaces on atomic deletion', () => {
    assert.deepEqual(removeQuoteTagFromText('hello @[Quote] world', '@[Quote]'), {
      newText: 'hello world',
      newCursor: 6,
    })
    assert.deepEqual(removeQuoteTagFromText('@[Quote] world', '@[Quote]'), {
      newText: 'world',
      newCursor: 0,
    })
    assert.deepEqual(removeQuoteTagFromText('hello @[Quote]', '@[Quote]'), {
      newText: 'hello',
      newCursor: 5,
    })
    assert.deepEqual(deleteQuoteRangeCleanly('hello @[Quote] world', 6, 14), {
      newText: 'hello world',
      newCursor: 6,
    })
  })

  it('finds adjacent quote tags for atomic Backspace and Delete', () => {
    const q1 = createQuoteAttachment('first', [], 'Quote')
    const text = 'abc @[Quote] def'
    const tagStart = text.indexOf('@[Quote]')
    const tagEnd = tagStart + '@[Quote]'.length

    const backHit = findAdjacentQuoteTagForDeletion(text, tagEnd, 'backward', [q1])
    assert.equal(backHit?.tag, '@[Quote]')
    assert.equal(backHit?.start, tagStart)
    assert.equal(backHit?.end, tagEnd)

    const fwdHit = findAdjacentQuoteTagForDeletion(text, tagStart, 'forward', [q1])
    assert.equal(fwdHit?.tag, '@[Quote]')
    assert.equal(findAdjacentQuoteTagForDeletion(text, tagStart, 'backward', [q1]), null)
  })

  it('inlines quote content in place of its tag when requested', () => {
    assert.equal(
      inlineQuoteAttachmentInText('请看 @[Quote] 这里', '@[Quote]', '被引用正文'),
      '请看 被引用正文 这里'
    )
    assert.equal(
      inlineQuoteAttachmentInText('只有文字', '@[Quote]', '被引用正文'),
      '只有文字\n被引用正文'
    )
  })

  it('builds deterministic quote signatures', () => {
    const q1 = createQuoteAttachment('alpha', [], 'Quote')
    const sig1 = buildQuoteAttachmentSignature([q1])
    const sig2 = buildQuoteAttachmentSignature([{ ...q1, content: 'beta' }])
    assert.notEqual(sig1, sig2)
  })

  it('serializes contentEditable DOM nodes and handles empty Chromium placeholder BRs', () => {
    // Chromium leaves a bare <br> or <div><br></div> after Ctrl+A -> Backspace
    assert.equal(serializeDomNodesToText(elNode('DIV', {}, [elNode('BR')])), '')
    assert.equal(
      serializeDomNodesToText(elNode('DIV', {}, [elNode('DIV', {}, [elNode('BR')])])),
      ''
    )

    const root = elNode('DIV', {}, [
      textNode('而是像antigravity这样的\u00A0'),
      elNode('SPAN', { 'data-quote-tag': '@[Quote]' }, [textNode('❝ 步需求...')]),
      elNode('BR'),
      textNode('下一行\u200B'),
      elNode('BR', { 'data-sentinel': 'true' }),
    ])

    assert.equal(serializeDomNodesToText(root), '而是像antigravity这样的 @[Quote]\n下一行')
  })

  it('computes canonical selection offsets in lockstep with block and inline DOM serialization', () => {
    const line2Text = textNode('line2')
    const root = elNode('DIV', {}, [
      textNode('line1'),
      elNode('DIV', {}, [line2Text, elNode('BR')]),
      elNode('DIV', {}, [elNode('BR')]),
    ])
    assert.equal(serializeDomNodesToText(root), 'line1\nline2\n')
    // Offset at index 3 inside 'line2' = 'line1\n'.length (6) + 3 = 9
    assert.equal(computeDomOffsetFromPoint(root, line2Text, 3), 9)

    // Middle empty line and leading empty line blocks serialize accurately
    assert.equal(
      serializeDomNodesToText(
        elNode('DIV', {}, [
          elNode('DIV', {}, [textNode('a')]),
          elNode('DIV', {}, [elNode('BR')]),
          elNode('DIV', {}, [textNode('b')]),
        ])
      ),
      'a\n\nb'
    )
    assert.equal(
      serializeDomNodesToText(
        elNode('DIV', {}, [
          elNode('DIV', {}, [elNode('BR')]),
          elNode('DIV', {}, [textNode('b')]),
        ])
      ),
      '\nb'
    )

    const chip = elNode('SPAN', { 'data-quote-tag': '@[Quote]' }, [textNode('preview')])
    const afterChip = textNode(' end')
    const chipRoot = elNode('DIV', {}, [textNode('hi '), chip, afterChip])
    assert.equal(computeDomOffsetFromPoint(chipRoot, chipRoot, 1), 3)
    assert.equal(computeDomOffsetFromPoint(chipRoot, chipRoot, 2), 11)
    assert.equal(computeDomOffsetFromPoint(chipRoot, afterChip, 4), 15)
  })
})
