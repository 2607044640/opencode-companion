import type { MutableRefObject } from 'react'
import { matchesShortcut, type ShortcutsMap } from '../utils/shortcuts'
import { togglePinSessionId } from '../utils/pinning'
import { zoomIn, zoomOut, resetZoom } from '../utils/timeline-zoom'
import { getPreferences, resolveLanguage } from '../utils/preferences'
import { isValidTextSelection } from '../components/chat/selection-copy'

export function dispatchQuoteSelectionShortcut(activePane: 'main' | 'side'): void {
  const sel = window.getSelection()
  const selText = sel?.toString().trim()
  if (selText && isValidTextSelection(selText, document.activeElement)) {
    let targetPane: 'main' | 'side' = activePane
    try {
      const node = sel && sel.rangeCount > 0 ? sel.getRangeAt(0).commonAncestorContainer : null
      const el = node instanceof Element ? node : node?.parentElement
      if (el?.closest('[data-right-side-panel="true"]')) {
        targetPane = 'side'
      } else if (el?.closest('[data-pane-role="main"], main')) {
        targetPane = 'main'
      }
    } catch {}
    window.dispatchEvent(
      new CustomEvent('companion:quote-selection', {
        detail: { text: selText, targetPane },
      })
    )
  } else {
    const composer = document.querySelector(
      `[data-pane-role="${activePane}"] [data-composer-input="true"], [data-pane-role="${activePane}"] textarea, [data-composer-input="true"], textarea`
    ) as HTMLElement | null
    composer?.focus()
  }
}

export function toggleActiveSessionPinWithToast(sessionId: string | null): void {
  if (!sessionId) return
  const res = togglePinSessionId(sessionId)
  const isZh = resolveLanguage(getPreferences().language) === 'zh-CN'
  const msg = res.pinned
    ? (isZh ? '已置顶当前对话 (Ctrl+Shift+P)' : 'Pinned conversation (Ctrl+Shift+P)')
    : (isZh ? '已取消置顶当前对话 (Ctrl+Shift+P)' : 'Unpinned conversation (Ctrl+Shift+P)')
  window.dispatchEvent(
    new CustomEvent('opencode:toast', {
      detail: { message: msg, duration: 2000 },
    })
  )
}

export function dispatchArchiveToggleToast(archived: boolean, shortcutLabel: string): void {
  const isZh = resolveLanguage(getPreferences().language) === 'zh-CN'
  const msg = archived
    ? (isZh ? `已归档并隐藏当前对话 (${shortcutLabel})` : `Archived & hid conversation (${shortcutLabel})`)
    : (isZh ? `已取消归档当前对话 (${shortcutLabel})` : `Unarchived conversation (${shortcutLabel})`)
  window.dispatchEvent(
    new CustomEvent('opencode:toast', {
      detail: { message: msg, duration: 2000 },
    })
  )
}

export function handleTimelineZoomShortcut(e: KeyboardEvent, shortcuts: ShortcutsMap): boolean {
  const isCtrlKey = (e.ctrlKey || e.metaKey) && !e.altKey
  const prefs = getPreferences()
  if (!isCtrlKey || !prefs.showTimelineZoomWidget) {
    return false
  }
  if (
    e.key === '=' ||
    e.key === '+' ||
    e.code === 'Equal' ||
    e.code === 'NumpadAdd' ||
    matchesShortcut(e, shortcuts.zoomIn)
  ) {
    e.preventDefault()
    e.stopPropagation()
    zoomIn()
    return true
  }
  if (
    e.key === '-' ||
    e.key === '_' ||
    e.code === 'Minus' ||
    e.code === 'NumpadSubtract' ||
    matchesShortcut(e, shortcuts.zoomOut)
  ) {
    e.preventDefault()
    e.stopPropagation()
    zoomOut()
    return true
  }
  if (
    e.key !== '0' &&
    e.code !== 'Digit0' &&
    e.code !== 'Numpad0' &&
    matchesShortcut(e, shortcuts.zoomReset)
  ) {
    e.preventDefault()
    e.stopPropagation()
    resetZoom()
    return true
  }
  return false
}

export function registerMouseNavigationListeners(
  onHistoryBackRef: MutableRefObject<(() => void) | undefined>,
  onHistoryForwardRef: MutableRefObject<(() => void) | undefined>
): () => void {
  let lastNavTime = 0

  const triggerHistoryNav = (direction: 'back' | 'forward') => {
    const now = Date.now()
    if (now - lastNavTime < 100) return
    lastNavTime = now

    if (direction === 'back') {
      if (onHistoryBackRef.current) {
        onHistoryBackRef.current()
      } else {
        window.dispatchEvent(new CustomEvent('opencode-history-back'))
      }
    } else {
      if (onHistoryForwardRef.current) {
        onHistoryForwardRef.current()
      } else {
        window.dispatchEvent(new CustomEvent('opencode-history-forward'))
      }
    }
  }

  const handlePointerDown = (e: PointerEvent) => {
    // Intercept mouse side buttons early to prevent browser navigation away from PWA
    if (e.button === 3 || e.button === 4) {
      e.preventDefault()
      e.stopPropagation()
    }
  }

  const handleMouseDown = (e: MouseEvent) => {
    const prefs = getPreferences()

    // 1. Mouse side button 3 (Back / XButton1)
    if (e.button === 3) {
      e.preventDefault()
      e.stopPropagation()
      if (prefs.mouseSideButtonNavigation ?? true) {
        triggerHistoryNav('back')
      }
      return
    }

    // 2. Mouse side button 4 (Forward / XButton2)
    if (e.button === 4) {
      e.preventDefault()
      e.stopPropagation()
      if (prefs.mouseSideButtonToggleDialogue && !prefs.mouseSideButtonNavigation) {
        window.dispatchEvent(new CustomEvent('opencode-toggle-center-dialogue'))
      } else if (prefs.mouseSideButtonNavigation ?? true) {
        triggerHistoryNav('forward')
      }
      return
    }

    // 3. Alt + Left Click (Back)
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
      e.preventDefault()
      e.stopPropagation()
      triggerHistoryNav('back')
      return
    }

    // 4. Alt + Right Click (Forward)
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 2) {
      e.preventDefault()
      e.stopPropagation()
      triggerHistoryNav('forward')
      return
    }
  }

  const handleMouseUp = (e: MouseEvent) => {
    if (e.button === 3 || e.button === 4 || (e.altKey && (e.button === 0 || e.button === 2))) {
      e.preventDefault()
      e.stopPropagation()
    }
  }

  const handleAuxClick = (e: MouseEvent) => {
    if (e.button === 3 || e.button === 4) {
      e.preventDefault()
      e.stopPropagation()
    }
  }

  const handleClick = (e: MouseEvent) => {
    if (e.altKey && (e.button === 0 || e.button === 2)) {
      e.preventDefault()
      e.stopPropagation()
    }
  }

  const handleContextMenu = (e: MouseEvent) => {
    // Suppress native context menu when Alt + Right Click is used for navigation
    if (e.altKey) {
      e.preventDefault()
      e.stopPropagation()
    }
  }

  window.addEventListener('pointerdown', handlePointerDown, { capture: true })
  window.addEventListener('mousedown', handleMouseDown, { capture: true })
  window.addEventListener('mouseup', handleMouseUp, { capture: true })
  window.addEventListener('auxclick', handleAuxClick, { capture: true })
  window.addEventListener('click', handleClick, { capture: true })
  window.addEventListener('contextmenu', handleContextMenu, { capture: true })

  return () => {
    window.removeEventListener('pointerdown', handlePointerDown, { capture: true })
    window.removeEventListener('mousedown', handleMouseDown, { capture: true })
    window.removeEventListener('mouseup', handleMouseUp, { capture: true })
    window.removeEventListener('auxclick', handleAuxClick, { capture: true })
    window.removeEventListener('click', handleClick, { capture: true })
    window.removeEventListener('contextmenu', handleContextMenu, { capture: true })
  }
}
