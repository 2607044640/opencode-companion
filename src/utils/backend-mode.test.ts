import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  applyBackendModeTheme,
  canonicalizeDirectoryForMode,
  resolveInitialPickMode,
  shouldAutoFallbackToLinux,
} from './backend-mode'

describe('backend-mode frontend helpers', () => {
  test('canonicalizeDirectoryForMode maps all 4 project roots for linux vs windows', () => {
    assert.equal(canonicalizeDirectoryForMode('C:\\APISpace', 'linux'), '/home/developer/projects/APISpace')
    assert.equal(canonicalizeDirectoryForMode('C:\\APISpace', 'windows'), 'C:/APISpace')
    assert.equal(canonicalizeDirectoryForMode('/home/developer/projects/APISpace', 'windows'), 'C:/APISpace')
    assert.equal(canonicalizeDirectoryForMode('AISpace', 'windows'), 'C:/Godot/AISpace')
    assert.equal(canonicalizeDirectoryForMode('C:/Godot/AISpace', 'linux'), '/home/developer/projects/AISpace')
    assert.equal(canonicalizeDirectoryForMode('/workspace/projects/ObsidianNote', 'windows'), 'C:/ObsidianNote')
    assert.equal(canonicalizeDirectoryForMode(undefined, 'windows'), undefined)
  })

  test('canonicalizeDirectoryForMode rejects paths outside the 4 project roots', () => {
    assert.throws(() => canonicalizeDirectoryForMode('C:\\Windows', 'windows'))
    assert.throws(() => canonicalizeDirectoryForMode('C:\\APIGatewayData', 'windows'))
    assert.throws(() => canonicalizeDirectoryForMode('/etc/passwd', 'linux'))
  })

  test('shouldAutoFallbackToLinux protects F5 reload in active windows tab and falls back on fresh tabs', () => {
    assert.equal(shouldAutoFallbackToLinux('windows', null), true)
    assert.equal(shouldAutoFallbackToLinux('windows', '0'), true)
    assert.equal(shouldAutoFallbackToLinux('windows', '1'), false)
    assert.equal(shouldAutoFallbackToLinux('linux', null), false)
  })

  test('resolveInitialPickMode requires pick on fresh open and preserves F5 choice', () => {
    assert.equal(resolveInitialPickMode(null), null)
    assert.equal(resolveInitialPickMode(''), null)
    assert.equal(resolveInitialPickMode('other'), null)
    assert.equal(resolveInitialPickMode('linux'), 'linux')
    assert.equal(resolveInitialPickMode('windows'), 'windows')
  })

  test('applyBackendModeTheme updates icon links, theme-color, and document title', () => {
    const attrs = new Map<string, string>()
    const svgLink = {
      type: 'image/svg+xml',
      getAttribute: (k: string) => (k === 'href' ? '/favicon.svg?v=4' : null),
      setAttribute: (k: string, v: string) => attrs.set(`svg:${k}`, v),
    }
    const icoLink = {
      type: 'image/x-icon',
      getAttribute: (k: string) => (k === 'href' ? '/favicon.ico?v=4' : null),
      setAttribute: (k: string, v: string) => attrs.set(`ico:${k}`, v),
    }
    const fakeDoc = {
      title: 'OpenCode Web Companion',
      querySelectorAll: () => [svgLink, icoLink],
      querySelector: () => ({ setAttribute: (k: string, v: string) => attrs.set(`meta:${k}`, v) }),
    } as unknown as Document

    applyBackendModeTheme('windows', fakeDoc)
    assert.equal(fakeDoc.title, '[WIN] OpenCode Companion')
    assert.equal(attrs.get('svg:href'), '/favicon-win.svg?v=1')
    assert.equal(attrs.get('ico:href'), '/favicon-win.svg?v=1')
    assert.equal(attrs.get('meta:content'), undefined)

    applyBackendModeTheme('linux', fakeDoc)
    assert.equal(fakeDoc.title, 'OpenCode Web Companion')
    assert.equal(attrs.get('svg:href'), '/favicon.svg?v=4')
    assert.equal(attrs.get('meta:content'), undefined)
  })
})
