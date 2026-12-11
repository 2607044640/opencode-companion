import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_CATEGORIES,
  filterShortcutKeys,
  matchesShortcut,
  isIMEActive,
  getShortcuts,
  createDoubleTapTracker,
  isEditableTarget,
  hasActiveOverlay,
} from './shortcuts'

describe('shortcuts matching and registration', () => {
  it('uses A for archive conversation, S for the session board, and Q for topology, without matching plain select-all', () => {
    const event = { key: 'a', ctrlKey: true, shiftKey: true, altKey: false, metaKey: false } as KeyboardEvent
    assert.equal(matchesShortcut(event, DEFAULT_SHORTCUTS.toggleArchiveSession), true)
    assert.equal(matchesShortcut(event, DEFAULT_SHORTCUTS.toggleSessionBoard), false)
    assert.equal(matchesShortcut({ ...event, key: 's' } as KeyboardEvent, DEFAULT_SHORTCUTS.toggleSessionBoard), true)
    assert.equal(matchesShortcut(event, DEFAULT_SHORTCUTS.toggleSubagentTopology), false)
    assert.equal(matchesShortcut({ ...event, key: 'q' } as KeyboardEvent, DEFAULT_SHORTCUTS.toggleSubagentTopology), true)
    assert.equal(matchesShortcut({ ...event, key: 'g' } as KeyboardEvent, DEFAULT_SHORTCUTS.toggleSwarmBoard), true)
    assert.equal(matchesShortcut({ ...event, shiftKey: false } as KeyboardEvent, DEFAULT_SHORTCUTS.toggleArchiveSession), false)
    const rightPanelEvent = { key: 'b', ctrlKey: true, shiftKey: true, altKey: false, metaKey: false } as KeyboardEvent
    assert.equal(matchesShortcut(rightPanelEvent, DEFAULT_SHORTCUTS.toggleRightSidePanel), true)
    assert.equal(matchesShortcut(rightPanelEvent, DEFAULT_SHORTCUTS.toggleSidebar), false)
    assert.equal(matchesShortcut({ ...rightPanelEvent, shiftKey: false } as KeyboardEvent, DEFAULT_SHORTCUTS.toggleRightSidePanel), false)
    assert.equal(matchesShortcut({ key: 'b', ctrlKey: true, altKey: true, shiftKey: false, metaKey: false } as KeyboardEvent, DEFAULT_SHORTCUTS.toggleRightSidePanel), false)
  })
  it('SHORTCUT_CATEGORIES defines all, map, dialogue, workspace, and general groups and filterShortcutKeys filters accurately', () => {
    const categoryIds = SHORTCUT_CATEGORIES.map((c) => c.id)
    assert.deepEqual(categoryIds, ['all', 'map', 'dialogue', 'workspace', 'general'])

    const allKeys = filterShortcutKeys(DEFAULT_SHORTCUTS, 'all')
    assert.equal(allKeys.length, Object.keys(DEFAULT_SHORTCUTS).length)

    const mapKeys = filterShortcutKeys(DEFAULT_SHORTCUTS, 'map')
    assert.ok(mapKeys.includes('toggleMap'))
    assert.ok(mapKeys.includes('addSessionToMap'))
    assert.ok(mapKeys.includes('mapUndo'))
    assert.ok(mapKeys.includes('mapRedo'))
    assert.ok(mapKeys.includes('mapFocus'))
    assert.ok(mapKeys.includes('mapCommentGroup'))
    assert.ok(mapKeys.includes('mapSelectAll'))
    assert.ok(mapKeys.includes('mapHome'))
    assert.ok(mapKeys.includes('mapRearrange'))
    assert.equal(mapKeys.length, 9)
    for (const k of mapKeys) {
      assert.equal(DEFAULT_SHORTCUTS[k].category, 'map')
    }

    const dialogueKeys = filterShortcutKeys(DEFAULT_SHORTCUTS, 'dialogue')
    assert.equal(dialogueKeys.length, 14)
    assert.ok(dialogueKeys.includes('quoteSelection'))
    assert.ok(dialogueKeys.includes('zoomIn'))
    assert.ok(dialogueKeys.includes('zoomOut'))
    assert.ok(dialogueKeys.includes('zoomReset'))
    assert.ok(dialogueKeys.includes('expandAllConversations'))
    assert.ok(dialogueKeys.includes('collapseAllConversations'))
    assert.ok(dialogueKeys.includes('toggleCenterDialogue'))
    for (const k of dialogueKeys) {
      assert.equal(DEFAULT_SHORTCUTS[k].category, 'dialogue')
    }

    const workspaceKeys = filterShortcutKeys(DEFAULT_SHORTCUTS, 'workspace')
    assert.equal(workspaceKeys.length, 15)
    assert.ok(workspaceKeys.includes('maximizeSidePanel'))
    assert.ok(workspaceKeys.includes('toggleSwarmBoard'))
    assert.ok(workspaceKeys.includes('toggleRightSidePanel'))
    assert.ok(workspaceKeys.includes('toggleSessionBoard'))
    assert.ok(workspaceKeys.includes('toggleArchiveSession'))
    assert.ok(workspaceKeys.includes('toggleSubagentTopology'))
    assert.ok(workspaceKeys.includes('togglePinSession'))
    assert.ok(workspaceKeys.includes('historyBack'))
    assert.ok(workspaceKeys.includes('historyForward'))
    for (const k of workspaceKeys) {
      assert.equal(DEFAULT_SHORTCUTS[k].category, 'workspace')
    }

    const generalKeys = filterShortcutKeys(DEFAULT_SHORTCUTS, 'general')
    assert.equal(generalKeys.length, 4)
    for (const k of generalKeys) {
      assert.equal(DEFAULT_SHORTCUTS[k].category, 'general')
    }

    assert.equal(
      mapKeys.length + dialogueKeys.length + workspaceKeys.length + generalKeys.length,
      allKeys.length
    )

    // Combined category + search query filtering
    const mapUndoFiltered = filterShortcutKeys(DEFAULT_SHORTCUTS, 'map', 'undo')
    assert.deepEqual(mapUndoFiltered, ['mapUndo'])
  })

  it('DEFAULT_SHORTCUTS includes tab navigation and close tab shortcuts', () => {
    assert.ok(DEFAULT_SHORTCUTS.nextTab)
    assert.equal(DEFAULT_SHORTCUTS.nextTab.key, 'Tab')
    assert.equal(DEFAULT_SHORTCUTS.nextTab.ctrlKey, true)
    assert.equal(DEFAULT_SHORTCUTS.nextTab.shiftKey, undefined)

    assert.ok(DEFAULT_SHORTCUTS.prevTab)
    assert.equal(DEFAULT_SHORTCUTS.prevTab.key, 'Tab')
    assert.equal(DEFAULT_SHORTCUTS.prevTab.ctrlKey, true)
    assert.equal(DEFAULT_SHORTCUTS.prevTab.shiftKey, true)

    assert.ok(DEFAULT_SHORTCUTS.closeActiveTab)
    assert.equal(DEFAULT_SHORTCUTS.closeActiveTab.key, 'w')
    assert.equal(DEFAULT_SHORTCUTS.closeActiveTab.ctrlKey, true)

    assert.ok(DEFAULT_SHORTCUTS.historyBack)
    assert.equal(DEFAULT_SHORTCUTS.historyBack.key, 'ArrowLeft')
    assert.equal(DEFAULT_SHORTCUTS.historyBack.altKey, true)

    assert.ok(DEFAULT_SHORTCUTS.historyForward)
    assert.equal(DEFAULT_SHORTCUTS.historyForward.key, 'ArrowRight')
    assert.equal(DEFAULT_SHORTCUTS.historyForward.altKey, true)
  })

  it('matches Ctrl + Tab for nextTab and rejects Ctrl + Shift + Tab', () => {
    const ctrlTabEvent = {
      key: 'Tab',
      code: 'Tab',
      ctrlKey: true,
      shiftKey: false,
      altKey: false,
      metaKey: false,
    } as KeyboardEvent

    assert.equal(matchesShortcut(ctrlTabEvent, DEFAULT_SHORTCUTS.nextTab), true)
    assert.equal(matchesShortcut(ctrlTabEvent, DEFAULT_SHORTCUTS.prevTab), false)
  })

  it('matches Ctrl + Shift + Tab for prevTab and rejects Ctrl + Tab', () => {
    const ctrlShiftTabEvent = {
      key: 'Tab',
      code: 'Tab',
      ctrlKey: true,
      shiftKey: true,
      altKey: false,
      metaKey: false,
    } as KeyboardEvent

    assert.equal(matchesShortcut(ctrlShiftTabEvent, DEFAULT_SHORTCUTS.prevTab), true)
    assert.equal(matchesShortcut(ctrlShiftTabEvent, DEFAULT_SHORTCUTS.nextTab), false)
  })

  it('matches Alt + ArrowLeft for historyBack and Alt + ArrowRight for historyForward', () => {
    const backEvent = {
      key: 'ArrowLeft',
      code: 'ArrowLeft',
      altKey: true,
      ctrlKey: false,
      shiftKey: false,
      metaKey: false,
    } as KeyboardEvent
    assert.equal(matchesShortcut(backEvent, DEFAULT_SHORTCUTS.historyBack), true)
    assert.equal(matchesShortcut(backEvent, DEFAULT_SHORTCUTS.historyForward), false)

    const forwardEvent = {
      key: 'ArrowRight',
      code: 'ArrowRight',
      altKey: true,
      ctrlKey: false,
      shiftKey: false,
      metaKey: false,
    } as KeyboardEvent
    assert.equal(matchesShortcut(forwardEvent, DEFAULT_SHORTCUTS.historyForward), true)
    assert.equal(matchesShortcut(forwardEvent, DEFAULT_SHORTCUTS.historyBack), false)
  })

  it('does not match Tab without Ctrl or with Alt', () => {
    const plainTab = {
      key: 'Tab',
      code: 'Tab',
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      metaKey: false,
    } as KeyboardEvent

    assert.equal(matchesShortcut(plainTab, DEFAULT_SHORTCUTS.nextTab), false)
    assert.equal(matchesShortcut(plainTab, DEFAULT_SHORTCUTS.prevTab), false)

    const altTab = {
      key: 'Tab',
      code: 'Tab',
      ctrlKey: true,
      shiftKey: false,
      altKey: true,
      metaKey: false,
    } as KeyboardEvent

    assert.equal(matchesShortcut(altTab, DEFAULT_SHORTCUTS.nextTab), false)
  })

  it('matches Ctrl + W for closeActiveTab', () => {
    const ctrlWEvent = {
      key: 'w',
      code: 'KeyW',
      ctrlKey: true,
      shiftKey: false,
      altKey: false,
      metaKey: false,
    } as KeyboardEvent

    assert.equal(matchesShortcut(ctrlWEvent, DEFAULT_SHORTCUTS.closeActiveTab), true)

    const plainW = {
      key: 'w',
      code: 'KeyW',
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      metaKey: false,
    } as KeyboardEvent

    assert.equal(matchesShortcut(plainW, DEFAULT_SHORTCUTS.closeActiveTab), false)
  })

  it('matches Ctrl + Shift + T for reopenClosedTab', () => {
    const ctrlShiftTEvent = {
      key: 't',
      code: 'KeyT',
      ctrlKey: true,
      shiftKey: true,
      altKey: false,
      metaKey: false,
    } as KeyboardEvent

    assert.equal(matchesShortcut(ctrlShiftTEvent, DEFAULT_SHORTCUTS.reopenClosedTab), true)

    const plainT = {
      key: 't',
      code: 'KeyT',
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      metaKey: false,
    } as KeyboardEvent

    assert.equal(matchesShortcut(plainT, DEFAULT_SHORTCUTS.reopenClosedTab), false)
  })

  it('matches Ctrl + Shift + O for expandAllConversations and Ctrl + Shift + C for collapseAllConversations', () => {
    const ctrlShiftO = {
      key: 'o',
      code: 'KeyO',
      ctrlKey: true,
      shiftKey: true,
      altKey: false,
      metaKey: false,
    } as KeyboardEvent
    assert.equal(matchesShortcut(ctrlShiftO, DEFAULT_SHORTCUTS.expandAllConversations), true)
    assert.equal(matchesShortcut(ctrlShiftO, DEFAULT_SHORTCUTS.collapseAllConversations), false)

    const ctrlShiftC = {
      key: 'c',
      code: 'KeyC',
      ctrlKey: true,
      shiftKey: true,
      altKey: false,
      metaKey: false,
    } as KeyboardEvent
    assert.equal(matchesShortcut(ctrlShiftC, DEFAULT_SHORTCUTS.collapseAllConversations), true)
    assert.equal(matchesShortcut(ctrlShiftC, DEFAULT_SHORTCUTS.expandAllConversations), false)
  })

  it('matches Ctrl + Shift + D for toggleCenterDialogue', () => {
    const ctrlShiftD = {
      key: 'd',
      code: 'KeyD',
      ctrlKey: true,
      shiftKey: true,
      altKey: false,
      metaKey: false,
    } as KeyboardEvent
    assert.equal(matchesShortcut(ctrlShiftD, DEFAULT_SHORTCUTS.toggleCenterDialogue), true)
    assert.equal(matchesShortcut(ctrlShiftD, DEFAULT_SHORTCUTS.expandAllConversations), false)
  })

  it('matches Ctrl + Shift + P for togglePinSession', () => {
    const ctrlShiftP = {
      key: 'p',
      code: 'KeyP',
      ctrlKey: true,
      shiftKey: true,
      altKey: false,
      metaKey: false,
    } as KeyboardEvent
    assert.equal(matchesShortcut(ctrlShiftP, DEFAULT_SHORTCUTS.togglePinSession), true)

    const plainP = {
      key: 'p',
      code: 'KeyP',
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      metaKey: false,
    } as KeyboardEvent
    assert.equal(matchesShortcut(plainP, DEFAULT_SHORTCUTS.togglePinSession), false)
  })

  it('getShortcuts() populates newly introduced tab shortcuts if missing in storage', () => {
    const shortcuts = getShortcuts()
    assert.ok(shortcuts.reopenClosedTab)
    assert.ok(shortcuts.nextTab)
    assert.ok(shortcuts.prevTab)
    assert.ok(shortcuts.closeActiveTab)
    assert.ok(shortcuts.prevDialogue)
    assert.ok(shortcuts.nextDialogue)
    assert.ok(shortcuts.jumpToTop)
    assert.ok(shortcuts.jumpToBottom)
    assert.ok(shortcuts.expandAllConversations)
    assert.ok(shortcuts.collapseAllConversations)
    assert.ok(shortcuts.togglePinSession)
    assert.equal(DEFAULT_SHORTCUTS.toggleRightSidePanel.label, 'Ctrl + Shift + B')
  })

  it('migrates previous default Ctrl+Alt+B toggleRightSidePanel binding to Ctrl+Shift+B once', () => {
    const store: Record<string, string> = {
      opencode_companion_shortcuts: JSON.stringify({
        toggleRightSidePanel: {
          key: 'b',
          ctrlKey: true,
          altKey: true,
          description: 'Old binding',
          label: 'Ctrl + Alt + B',
          category: 'workspace',
        },
      }),
    }
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => {
          store[k] = String(v)
        },
      },
    })
    try {
      const migrated = getShortcuts()
      assert.equal(migrated.toggleRightSidePanel.shiftKey, true)
      assert.equal(Boolean(migrated.toggleRightSidePanel.altKey), false)
      assert.equal(migrated.toggleRightSidePanel.label, 'Ctrl + Shift + B')
      assert.equal(store['opencode_swap_right_panel_shortcut_v1'], 'true')
    } finally {
      if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
      else delete (globalThis as any).localStorage
    }
  })

  it('migrates legacy A/Q collisions and swaps old Ctrl+Shift+A board binding to Ctrl+Shift+S for archive default', () => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    const store: Record<string, string> = {}
    store['opencode_companion_shortcuts'] = JSON.stringify({
      openSettings: { ...DEFAULT_SHORTCUTS.openSettings, key: 'a', ctrlKey: true, shiftKey: true },
    })
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => {
          store[k] = String(v)
        },
      },
    })
    try {
      const migrated = getShortcuts()
      assert.equal(migrated.toggleArchiveSession.key, 'a')
      assert.equal(migrated.toggleSessionBoard.key, 's')
      assert.equal(migrated.toggleSubagentTopology.key, 'q')
      assert.equal(migrated.openSettings.key, DEFAULT_SHORTCUTS.openSettings.key)

      delete store['opencode_swap_archive_board_shortcut_v1']
      store['opencode_companion_shortcuts'] = JSON.stringify({
        toggleSessionBoard: { key: 'a', ctrlKey: true, shiftKey: true, label: 'Ctrl + Shift + A', description: 'board', category: 'workspace' },
      })
      const swapped = getShortcuts()
      assert.equal(swapped.toggleSessionBoard.key, 's')
      assert.equal(swapped.toggleArchiveSession.key, 'a')
      assert.equal(store['opencode_swap_archive_board_shortcut_v1'], 'true')

      store['opencode_companion_shortcuts'] = JSON.stringify({
        toggleSessionBoard: { ...DEFAULT_SHORTCUTS.toggleSessionBoard, key: 'b' },
      })
      assert.equal(getShortcuts().toggleSessionBoard.key, 'b')
    } finally {
      if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
      else Reflect.deleteProperty(globalThis, 'localStorage')
    }
  })

  it('DEFAULT_SHORTCUTS defines jumpToTop and jumpToBottom as double-press shortcuts', () => {
    assert.equal(DEFAULT_SHORTCUTS.prevDialogue.key, 'ArrowUp')
    assert.equal(DEFAULT_SHORTCUTS.nextDialogue.key, 'ArrowDown')
    assert.equal(DEFAULT_SHORTCUTS.jumpToTop.kind, 'double-press')
    assert.equal(DEFAULT_SHORTCUTS.jumpToTop.key, 'ArrowUp')
    assert.equal(DEFAULT_SHORTCUTS.jumpToTop.tapCount, 2)

    assert.equal(DEFAULT_SHORTCUTS.jumpToBottom.kind, 'double-press')
    assert.equal(DEFAULT_SHORTCUTS.jumpToBottom.key, 'ArrowDown')
    assert.equal(DEFAULT_SHORTCUTS.jumpToBottom.tapCount, 2)
  })

  it('createDoubleTapTracker triggers on rapid second press and rejects single/slow/repeat', () => {
    const tracker = createDoubleTapTracker()

    const upEvent = {
      key: 'ArrowUp',
      repeat: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      metaKey: false,
    } as KeyboardEvent

    // 1. First tap should not trigger
    const firstRes = tracker.check(upEvent, DEFAULT_SHORTCUTS.jumpToTop)
    assert.equal(firstRes, false)

    // 2. Immediate second tap (repeat=true) should be ignored
    const repeatRes = tracker.check({ ...upEvent, repeat: true } as KeyboardEvent, DEFAULT_SHORTCUTS.jumpToTop)
    assert.equal(repeatRes, false)

    // 3. Different key tap resets state
    const wrongKeyRes = tracker.check({ ...upEvent, key: 'ArrowDown' } as KeyboardEvent, DEFAULT_SHORTCUTS.jumpToTop)
    assert.equal(wrongKeyRes, false)

    // 4. Valid rapid second tap with same key triggers true
    const tracker2 = createDoubleTapTracker()
    assert.equal(tracker2.check(upEvent, DEFAULT_SHORTCUTS.jumpToTop), false)
    assert.equal(tracker2.check(upEvent, DEFAULT_SHORTCUTS.jumpToTop), true)
  })

  it('isEditableTarget correctly identifies inputs, textareas, and contenteditable', () => {
    assert.equal(isEditableTarget(null), false)
    assert.equal(isEditableTarget({} as any), false)

    // Mock elements using plain objects matching tagName and isContentEditable
    const mockTextarea = { tagName: 'TEXTAREA', isContentEditable: false }
    assert.equal(isEditableTarget(mockTextarea as any), true)

    const mockInput = { tagName: 'INPUT', isContentEditable: false }
    assert.equal(isEditableTarget(mockInput as any), true)

    const mockDiv = { tagName: 'DIV', isContentEditable: false }
    assert.equal(isEditableTarget(mockDiv as any), false)

    const mockEditableDiv = { tagName: 'DIV', isContentEditable: true }
    assert.equal(isEditableTarget(mockEditableDiv as any), true)
  })

  it('hasActiveOverlay accurately detects presence of modal backdrops, dialogs, and overlays', () => {
    // 1. Without document / in non-DOM environment
    assert.equal(hasActiveOverlay(undefined), false)

    // 2. Empty mock document without overlays
    const emptyDoc = {
      querySelector: (_selector: string) => null,
    } as unknown as Document
    assert.equal(hasActiveOverlay(emptyDoc), false)

    // 3. Mock document with role="dialog"
    const dialogDoc = {
      querySelector: (selector: string) => (selector.includes('[role="dialog"]') ? {} : null),
    } as unknown as Document
    assert.equal(hasActiveOverlay(dialogDoc), true)

    // 4. Mock document with .fixed.inset-0
    const fixedInsetDoc = {
      querySelector: (selector: string) => (selector.includes('.fixed.inset-0') ? {} : null),
    } as unknown as Document
    assert.equal(hasActiveOverlay(fixedInsetDoc), true)

    // 5. Mock document with data-modal
    const dataModalDoc = {
      querySelector: (selector: string) => (selector.includes('[data-modal]') ? {} : null),
    } as unknown as Document
    assert.equal(hasActiveOverlay(dataModalDoc), true)
  })

  it('rejects Enter shortcut during IME composition (isComposing, keyCode 229, Process key)', () => {
    const enterShortcut = { key: 'Enter', description: 'Send Message', label: 'Enter' }

    // Standard Enter matches
    const normalEnter = { key: 'Enter', code: 'Enter' } as KeyboardEvent
    assert.equal(matchesShortcut(normalEnter, enterShortcut), true)

    // IME composition state
    const composingEnter = { key: 'Enter', code: 'Enter', isComposing: true } as unknown as KeyboardEvent
    assert.equal(matchesShortcut(composingEnter, enterShortcut), false)

    // Windows IME Process key
    const processKeyEvent = { key: 'Process', code: 'Enter', keyCode: 229 } as unknown as KeyboardEvent
    assert.equal(matchesShortcut(processKeyEvent, enterShortcut), false)

    // nativeEvent isComposing
    const nativeComposingEvent = { key: 'Enter', nativeEvent: { isComposing: true } } as unknown as KeyboardEvent
    assert.equal(matchesShortcut(nativeComposingEvent, enterShortcut), false)
  })

  it('isIMEActive respects composition ref and post-composition cooldown', () => {
    const normalEvent = { key: 'Enter', keyCode: 13 } as unknown as KeyboardEvent
    assert.equal(isIMEActive(normalEvent, false, 0), false)

    // Composing via ref
    assert.equal(isIMEActive(normalEvent, true, 0), true)

    // Within 60ms cooldown
    const recentEndTime = Date.now() - 20
    assert.equal(isIMEActive(normalEvent, false, recentEndTime, 60), true)

    // Past 60ms cooldown
    const oldEndTime = Date.now() - 100
    assert.equal(isIMEActive(normalEvent, false, oldEndTime, 60), false)
  })
})
