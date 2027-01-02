import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { safeSliceFront, safeSliceTail, stripDispatchEnvelope } from './text-slice'

describe('text-slice utilities', () => {
  it('safeSliceFront returns full string within limit and avoids splitting surrogate pairs', () => {
    assert.equal(safeSliceFront('hello', 10), 'hello')
    assert.equal(safeSliceFront('abcdef', 3), 'abc')
    const withEmoji = 'ab🚀cd'
    // 'a'(0) 'b'(1) high(2) low(3) 'c'(4) 'd'(5) -> maxLen 3 would cut between high and low surrogate
    assert.equal(safeSliceFront(withEmoji, 3), 'ab')
    assert.equal(safeSliceFront(withEmoji, 4), 'ab🚀')
  })

  it('safeSliceTail returns full string within limit and avoids splitting surrogate pairs', () => {
    assert.equal(safeSliceTail('hello', 10), 'hello')
    assert.equal(safeSliceTail('abcdef', 3), 'def')
    const withEmoji = 'ab🚀cd'
    // length 6, tailLen 3 starts at index 3 (low surrogate) -> advances to index 4 ('cd')
    assert.equal(safeSliceTail(withEmoji, 3), 'cd')
    assert.equal(safeSliceTail(withEmoji, 4), '🚀cd')
  })

  it('stripDispatchEnvelope removes [CALLER=HOST ...] prefixes and unwraps <user_intent>', () => {
    assert.equal(stripDispatchEnvelope(null), '')
    assert.equal(stripDispatchEnvelope(undefined), '')
    assert.equal(stripDispatchEnvelope('  plain prompt  '), 'plain prompt')
    assert.equal(
      stripDispatchEnvelope('[CALLER=HOST ID=1] [CALLER=HOST ID=2] actual prompt'),
      'actual prompt'
    )
    assert.equal(
      stripDispatchEnvelope(
        '[CALLER=HOST TASK_ID=abc]\n\n<user_intent>\nFix the build\n</user_intent>\n<context>foo</context>'
      ),
      'Fix the build'
    )
  })
})
