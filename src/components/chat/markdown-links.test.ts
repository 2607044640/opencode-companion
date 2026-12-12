import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { extractFileTarget, isExternalHttpUrl, markdownUrlTransform } from './markdown-links'

describe('markdownUrlTransform & extractFileTarget', () => {
  it('preserves web, file, sidecar, opencode, and desktop app protocol links', () => {
    assert.equal(markdownUrlTransform('https://example.com/docs'), 'https://example.com/docs')
    assert.equal(markdownUrlTransform('http://127.0.0.1:5173/?session=ses_1'), 'http://127.0.0.1:5173/?session=ses_1')
    assert.equal(markdownUrlTransform('file:///C:/APISpace/README.md#L10'), 'file:///C:/APISpace/README.md#L10')
    assert.equal(markdownUrlTransform('godot://run/res://scenes/cat.tscn'), 'godot://run/res://scenes/cat.tscn')
    assert.equal(markdownUrlTransform('obsidian://open?vault=Main&file=Notes'), 'obsidian://open?vault=Main&file=Notes')
    assert.equal(markdownUrlTransform('sidecar://swarm/swarm_board'), 'sidecar://swarm/swarm_board')
    assert.equal(markdownUrlTransform('opencode://swarm'), 'opencode://swarm')
    assert.equal(markdownUrlTransform('/?session=ses_abc'), '/?session=ses_abc')
  })

  it('blocks dangerous script and data schemes including whitespace-obfuscated variants', () => {
    assert.equal(markdownUrlTransform('javascript:alert(1)'), '')
    assert.equal(markdownUrlTransform('java\tscript:alert(1)'), '')
    assert.equal(markdownUrlTransform('VBScript:msgbox(1)'), '')
    assert.equal(markdownUrlTransform('data:text/html,<script>alert(1)</script>'), '')
  })

  it('extracts local file targets without hijacking app or web schemes', () => {
    assert.equal(extractFileTarget('file:///C:/APISpace/src/App.tsx#L10-L20'), 'C:/APISpace/src/App.tsx#L10-L20')
    assert.equal(extractFileTarget('C:\\APISpace\\README.md:12'), 'C:\\APISpace\\README.md:12')
    assert.equal(extractFileTarget(undefined, 'src/components/chat/MessageBubble.tsx'), 'src/components/chat/MessageBubble.tsx')

    assert.equal(extractFileTarget('https://example.com/guide.md', 'guide.md'), null)
    assert.equal(extractFileTarget('godot://run/cat.tscn', '▶ F6 运行：双足 Q 版小猫'), null)
    assert.equal(extractFileTarget('obsidian://open?vault=Demo&file=plan.md', 'plan.md'), null)
    assert.equal(extractFileTarget('vscode://file/C:/APISpace/src/App.tsx', 'App.tsx'), null)
  })

  it('distinguishes external http(s) URLs from custom protocol links', () => {
    assert.equal(isExternalHttpUrl('https://github.com'), true)
    assert.equal(isExternalHttpUrl('http://127.0.0.1:3000'), true)
    assert.equal(isExternalHttpUrl('godot://run/cat'), false)
    assert.equal(isExternalHttpUrl('file:///C:/foo.md'), false)
  })
})
