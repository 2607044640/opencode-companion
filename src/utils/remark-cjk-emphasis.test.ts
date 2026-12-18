import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import { COMPANION_REMARK_PLUGINS } from './remark-cjk-emphasis'

function renderMd(md: string): string {
  return renderToStaticMarkup(
    createElement(ReactMarkdown, { remarkPlugins: COMPANION_REMARK_PLUGINS }, md)
  )
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, '')
}

describe('remarkCjkEmphasis (parser-level CJK bold/italic/strikethrough)', () => {
  it('renders CJK bold ending with Chinese punctuation immediately followed by CJK text (Image 1 repro)', () => {
    const src = '- 罗先生，**有可能，这个怀疑有技术依据。**前面核对的 Tools'
    const html = renderMd(src)
    assert.ok(html.includes('<strong>有可能，这个怀疑有技术依据。</strong>'), html)
    assert.ok(!html.includes('**'), `Unexpected raw asterisks in HTML: ${html}`)
    // Zero invisible characters or added spaces — exact character-for-character fidelity on copy
    assert.ok(!html.includes('\u200B'))
    assert.equal(stripTags(html).trim(), '罗先生，有可能，这个怀疑有技术依据。前面核对的 Tools')
  })

  it('renders CJK bold wrapped in fullwidth parentheses, quotes, and brackets without spaces', () => {
    const cases = [
      {
        src: '这是**（重要提示）**的内容',
        expectedStrong: '<strong>（重要提示）</strong>',
        expectedPlain: '这是（重要提示）的内容',
      },
      {
        src: '查看**「配置文件」**后继续',
        expectedStrong: '<strong>「配置文件」</strong>',
        expectedPlain: '查看「配置文件」后继续',
      },
      {
        src: '开启**“严格模式”**来防止越界',
        expectedStrong: '<strong>“严格模式”</strong>',
        expectedPlain: '开启“严格模式”来防止越界',
      },
      {
        src: '成功率**100%**可用',
        expectedStrong: '<strong>100%</strong>',
        expectedPlain: '成功率100%可用',
      },
      {
        src: '先核对**`Tools`（配置）**再执行',
        expectedStrong: '<strong><code>Tools</code>（配置）</strong>',
        expectedPlain: '先核对Tools（配置）再执行',
      },
    ]

    for (const c of cases) {
      const html = renderMd(c.src)
      assert.ok(html.includes(c.expectedStrong), `Expected ${c.expectedStrong} in ${html}`)
      assert.ok(!html.includes('**'), `Stray ** in ${html}`)
      assert.ok(!html.includes('\u200B'))
      assert.equal(stripTags(html).trim(), c.expectedPlain)
    }
  })

  it('supports CJK italic, bold-italic, and GFM strikethrough adjacent to CJK punctuation', () => {
    const emHtml = renderMd('注意*这里很重要。*请仔细看')
    assert.ok(emHtml.includes('<em>这里很重要。</em>'), emHtml)
    assert.equal(stripTags(emHtml).trim(), '注意这里很重要。请仔细看')

    const strongEmHtml = renderMd('注意***非常关键！***立即处理')
    assert.ok(strongEmHtml.includes('<strong>非常关键！</strong>') || strongEmHtml.includes('<em>非常关键！</em>'), strongEmHtml)
    assert.ok(!strongEmHtml.includes('*'), strongEmHtml)

    const delHtml = renderMd('旧方案~~已经废弃。~~请用新方案')
    assert.ok(delHtml.includes('<del>已经废弃。</del>'), delHtml)
    assert.equal(stripTags(delHtml).trim(), '旧方案已经废弃。请用新方案')
  })

  it('preserves inline code, fenced code blocks, escaped asterisks, snake_case, and ASCII math', () => {
    assert.ok(renderMd('`**不应加粗。**前面`').includes('<code>**不应加粗。**前面</code>'))
    assert.ok(renderMd('```md\n**代码块。**前面\n```').includes('**代码块。**前面'))
    assert.equal(stripTags(renderMd('\\*\\*转义。\\*\\*前面')).trim(), '**转义。**前面')
    assert.ok(!renderMd('use foo_bar_baz here').includes('<em>'))
    assert.ok(!renderMd('compute foo*(bar) + (baz)*qux').includes('<em>'))
  })
})
