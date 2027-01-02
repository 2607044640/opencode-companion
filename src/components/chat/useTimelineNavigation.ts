import { useEffect, useRef, useState, useCallback } from 'react'
import type { Message, SessionStatusPayload } from '../../types/opencode'
import { findJumpTargetIndex, findNextJumpTargetIndex } from './quick-jump'
import {
  getShortcuts,
  createDoubleTapTracker,
  isEditableTarget,
  matchesShortcut,
  hasActiveOverlay,
} from '../../utils/shortcuts'
import { findCenterDialogueElement } from '../../utils/center-dialogue-finder'

// Parameters for managing chat timeline scrolling, quick-jump, zoom, and pane shortcuts.
export interface UseTimelineNavigationParams {
  messages: Message[]
  sessionStatus: SessionStatusPayload
  currentSessionId: string | null
  revertMessageId?: string
  targetMessageId?: string | null
  onTargetMessageScrolled?: () => void
  isActivePane: boolean
  isConfirmUndoOpen: boolean
  showTimelineZoomWidget: boolean
  zoomIn: () => void
  zoomOut: () => void
}

// Manages timeline container scrolling, auto-scroll latch, quick-jump navigation, Ctrl+Wheel zoom, center-dialogue toggle, and resize observers.
export function useTimelineNavigation({
  messages,
  sessionStatus,
  currentSessionId,
  revertMessageId,
  targetMessageId,
  onTargetMessageScrolled,
  isActivePane,
  isConfirmUndoOpen,
  showTimelineZoomWidget,
  zoomIn,
  zoomOut,
}: UseTimelineNavigationParams) {
  const containerRef = useRef<HTMLDivElement>(null)
  const isAutoScrollEnabled = useRef(true)
  const lastTargetIndexRef = useRef<number | null>(null)
  const lastTargetTimeRef = useRef<number>(0)
  const prevSessionIdRef = useRef<string | null>(null)
  const isInitialSessionLoadRef = useRef<boolean>(true)
  const prevRevertMessageIdRef = useRef<string | null>(revertMessageId || null)
  const [showScrollBottom, setShowScrollBottom] = useState(false)

  // Ctrl + Wheel: smoothly scale conversation font zoom level (only when timeline zoom widget is enabled)
  useEffect(() => {
    if (!showTimelineZoomWidget) return
    const container = containerRef.current
    if (!container) return

    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      if (e.deltaY < 0) {
        zoomIn()
      } else if (e.deltaY > 0) {
        zoomOut()
      }
    }

    container.addEventListener('wheel', handleWheel, { passive: false })
    return () => {
      container.removeEventListener('wheel', handleWheel)
    }
  }, [zoomIn, zoomOut, showTimelineZoomWidget])

  // Mouse upper side button & shortcut: toggle dialogue block at screen center
  useEffect(() => {
    let lastTriggerTime = 0

    const triggerToggleCenter = () => {
      const now = Date.now()
      if (now - lastTriggerTime < 150) return
      lastTriggerTime = now

      if (hasActiveOverlay()) return
      if (!containerRef.current) return

      const match = findCenterDialogueElement(containerRef.current)
      if (!match) return

      if (match.isCollapsible) {
        window.dispatchEvent(
          new CustomEvent('opencode-toggle-dialogue', {
            detail: { messageId: match.messageId },
          })
        )

        // Visual pulse indicator on the toggled dialogue block
        match.element.classList.remove('highlight-pulse')
        void match.element.offsetWidth
        match.element.classList.add('highlight-pulse')
        setTimeout(() => {
          match.element?.classList.remove('highlight-pulse')
        }, 1200)
      }
    }

    const handleShortcutToggle = () => {
      if (!isActivePane) return
      triggerToggleCenter()
    }

    window.addEventListener('opencode-toggle-center-dialogue', handleShortcutToggle)

    return () => {
      window.removeEventListener('opencode-toggle-center-dialogue', handleShortcutToggle)
    }
  }, [isActivePane])

  // Track if user scrolled up manually
  const handleScroll = useCallback(() => {
    if (!containerRef.current) return
    const { scrollTop, scrollHeight, clientHeight } = containerRef.current
    const isAtBottom = scrollHeight - scrollTop - clientHeight < 80
    isAutoScrollEnabled.current = isAtBottom
    setShowScrollBottom(!isAtBottom && scrollHeight > clientHeight + 100)
  }, [])

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    setShowScrollBottom(false)
    if (!containerRef.current) return
    const container = containerRef.current
    if (behavior === 'smooth') {
      container.scrollTo({
        top: container.scrollHeight,
        behavior: 'smooth',
      })
    } else {
      container.scrollTop = container.scrollHeight
    }
  }, [])

  const scrollElementIntoContainer = useCallback(
    (el: HTMLElement, block: 'start' | 'center' = 'start', behavior: ScrollBehavior = 'smooth') => {
      if (!containerRef.current || !el) return
      const container = containerRef.current
      const containerRect = container.getBoundingClientRect()
      const elRect = el.getBoundingClientRect()

      let targetTop = elRect.top - containerRect.top + container.scrollTop
      if (block === 'center') {
        targetTop -= container.clientHeight / 2 - elRect.height / 2
      } else {
        targetTop -= 16
      }

      container.scrollTo({
        top: Math.max(0, targetTop),
        behavior,
      })
    },
    []
  )

  const handleScrollToRecentUserMessage = useCallback(() => {
    if (!containerRef.current) return
    const container = containerRef.current
    const userEls = Array.from(
      container.querySelectorAll<HTMLElement>('[data-message-role="user"]')
    )

    if (userEls.length === 0) {
      isAutoScrollEnabled.current = false
      if (container.scrollTop > 0) {
        container.scrollTo({ top: 0, behavior: 'smooth' })
      }
      return
    }

    const now = Date.now()
    const containerRect = container.getBoundingClientRect()
    const rects = userEls.map((el, index) => {
      const r = el.getBoundingClientRect()
      return { index, top: r.top, bottom: r.bottom }
    })

    let targetIdx = findJumpTargetIndex(containerRect.top, rects)

    // Monotonically step back if rapid clicks occurred during smooth-scroll animation
    if (
      lastTargetIndexRef.current !== null &&
      now - lastTargetTimeRef.current < 750 &&
      lastTargetIndexRef.current > 0
    ) {
      targetIdx = lastTargetIndexRef.current - 1
    }

    if (targetIdx === null) {
      isAutoScrollEnabled.current = false
      if (container.scrollTop > 30) {
        container.scrollTo({ top: 0, behavior: 'smooth' })
      } else {
        container.scrollBy({ top: -Math.min(250, container.clientHeight * 0.4), behavior: 'smooth' })
      }
      lastTargetIndexRef.current = null
      return
    }

    lastTargetIndexRef.current = targetIdx
    lastTargetTimeRef.current = now

    const targetEl = userEls[targetIdx]
    if (targetEl) {
      isAutoScrollEnabled.current = false
      scrollElementIntoContainer(targetEl, 'start', 'smooth')

      // Visual pulse indicator
      targetEl.classList.remove('highlight-pulse')
      void targetEl.offsetWidth
      targetEl.classList.add('highlight-pulse')
      setTimeout(() => {
        targetEl?.classList.remove('highlight-pulse')
      }, 1600)
    }
  }, [scrollElementIntoContainer])

  const handleScrollToNextUserMessage = useCallback(() => {
    if (!containerRef.current) return
    const container = containerRef.current
    const userEls = Array.from(
      container.querySelectorAll<HTMLElement>('[data-message-role="user"]')
    )

    if (userEls.length === 0) {
      scrollToBottom('smooth')
      return
    }

    const now = Date.now()
    const containerRect = container.getBoundingClientRect()
    const rects = userEls.map((el, index) => {
      const r = el.getBoundingClientRect()
      return { index, top: r.top, bottom: r.bottom }
    })

    let targetIdx = findNextJumpTargetIndex(containerRect.top, rects)

    // Monotonically step forward if rapid clicks occurred during smooth-scroll animation
    if (
      lastTargetIndexRef.current !== null &&
      now - lastTargetTimeRef.current < 750 &&
      lastTargetIndexRef.current < userEls.length - 1
    ) {
      targetIdx = lastTargetIndexRef.current + 1
    }

    if (targetIdx === null) {
      // Reached past the last user message: scroll through remaining response content or snap to bottom
      const remainingScroll = container.scrollHeight - container.scrollTop - container.clientHeight
      if (remainingScroll > 40) {
        container.scrollBy({ top: Math.min(300, remainingScroll), behavior: 'smooth' })
      } else {
        isAutoScrollEnabled.current = true
        scrollToBottom('smooth')
      }
      lastTargetIndexRef.current = null
      return
    }

    lastTargetIndexRef.current = targetIdx
    lastTargetTimeRef.current = now

    const targetEl = userEls[targetIdx]
    if (targetEl) {
      isAutoScrollEnabled.current = false
      scrollElementIntoContainer(targetEl, 'start', 'smooth')

      // Visual pulse indicator
      targetEl.classList.remove('highlight-pulse')
      void targetEl.offsetWidth
      targetEl.classList.add('highlight-pulse')
      setTimeout(() => {
        targetEl?.classList.remove('highlight-pulse')
      }, 1600)
    }
  }, [scrollElementIntoContainer, scrollToBottom])

  const handleScrollToTop = useCallback(() => {
    lastTargetIndexRef.current = 0
    lastTargetTimeRef.current = Date.now()
    isAutoScrollEnabled.current = false
    containerRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }, [])

  const handleScrollToAbsoluteBottom = useCallback(() => {
    lastTargetIndexRef.current = null
    lastTargetTimeRef.current = Date.now()
    isAutoScrollEnabled.current = true
    scrollToBottom('smooth')
  }, [scrollToBottom])

  const handleScrollBottomClick = useCallback(() => {
    isAutoScrollEnabled.current = true
    scrollToBottom('smooth')
  }, [scrollToBottom])

  const handleJumpToUserIndex = useCallback(
    (userIndex: number) => {
      if (!containerRef.current) return
      const container = containerRef.current
      const userEls = Array.from(
        container.querySelectorAll<HTMLElement>('[data-message-role="user"]')
      )
      const targetEl = userEls[userIndex]
      if (targetEl) {
        lastTargetIndexRef.current = userIndex
        lastTargetTimeRef.current = Date.now()
        isAutoScrollEnabled.current = false
        scrollElementIntoContainer(targetEl, 'start', 'smooth')

        // Visual pulse indicator
        targetEl.classList.remove('highlight-pulse')
        void targetEl.offsetWidth
        targetEl.classList.add('highlight-pulse')
        setTimeout(() => {
          targetEl?.classList.remove('highlight-pulse')
        }, 1600)
      }
    },
    [scrollElementIntoContainer]
  )

  // Up/Down keyboard shortcuts listener with double-tap support and Edge Caret Browsing defense
  useEffect(() => {
    const tracker = createDoubleTapTracker()

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isActivePane) return
      // 1. Never intercept when user is typing inside an editable field (prompt textarea, input, contenteditable)
      if (isEditableTarget(e.target)) return

      // 2. Never intercept if ConfirmUndoModal is open
      if (isConfirmUndoOpen) return

      // 3. Never intercept if ANY modal, overlay, dialog, drawer, or dropdown is open in the UI
      if (hasActiveOverlay()) return

      // 4. Never intercept if the event target itself is inside any modal or overlay container
      if (
        (e.target as HTMLElement | null)?.closest?.(
          '[role="dialog"], [aria-modal="true"], .fixed.inset-0, [data-modal]'
        )
      ) {
        return
      }

      const shortcuts = getShortcuts()

      const isUp =
        (e.key === 'ArrowUp' ||
          matchesShortcut(e, shortcuts.jumpToTop) ||
          matchesShortcut(e, shortcuts.prevDialogue)) &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey

      const isDown =
        (e.key === 'ArrowDown' ||
          matchesShortcut(e, shortcuts.jumpToBottom) ||
          matchesShortcut(e, shortcuts.nextDialogue)) &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey

      if (isUp || isDown) {
        // ALWAYS prevent default and stop propagation in capture phase to completely block Edge from Caret Browsing ("浏览文本")
        e.preventDefault()
        e.stopPropagation()

        // Ignore key repeats to avoid rapid fire when holding key
        if (e.repeat) return

        if (isUp) {
          if (tracker.check(e, shortcuts.jumpToTop)) {
            handleScrollToTop()
          } else {
            handleScrollToRecentUserMessage()
          }
        } else if (isDown) {
          if (tracker.check(e, shortcuts.jumpToBottom)) {
            handleScrollToAbsoluteBottom()
          } else {
            handleScrollToNextUserMessage()
          }
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown, { capture: true })
    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true })
      tracker.reset()
    }
  }, [
    isActivePane,
    isConfirmUndoOpen,
    handleScrollToRecentUserMessage,
    handleScrollToNextUserMessage,
    handleScrollToTop,
    handleScrollToAbsoluteBottom,
  ])

  useEffect(() => {
    // If switching to a different session
    if (currentSessionId !== prevSessionIdRef.current) {
      prevSessionIdRef.current = currentSessionId
      isInitialSessionLoadRef.current = true
      isAutoScrollEnabled.current = true
    }

    if (!targetMessageId && containerRef.current) {
      if (isInitialSessionLoadRef.current) {
        // Immediate snap to bottom on initial session open — NO disorienting scroll animation!
        if (messages.length > 0) {
          containerRef.current.scrollTop = containerRef.current.scrollHeight
          isInitialSessionLoadRef.current = false
        }
      } else if (isAutoScrollEnabled.current) {
        // Active streaming / ongoing message additions: smooth scroll container
        scrollToBottom('smooth')
      }
    }
  }, [messages, sessionStatus, targetMessageId, currentSessionId, scrollToBottom])

  // Jump to specific message target (e.g. from Cross-Message Full-Text Search hit)
  useEffect(() => {
    if (!targetMessageId || !containerRef.current) return

    const timer = setTimeout(() => {
      if (!containerRef.current) return
      const targetEl = containerRef.current.querySelector<HTMLElement>(
        `[data-message-id="${targetMessageId}"]`
      )

      if (targetEl) {
        isAutoScrollEnabled.current = false
        scrollElementIntoContainer(targetEl, 'center', 'smooth')
        targetEl.classList.remove('highlight-pulse')
        void targetEl.offsetWidth
        targetEl.classList.add('highlight-pulse')
        setTimeout(() => {
          targetEl?.classList.remove('highlight-pulse')
        }, 2000)
        onTargetMessageScrolled?.()
      }
    }, 150)

    return () => clearTimeout(timer)
  }, [targetMessageId, messages, onTargetMessageScrolled, scrollElementIntoContainer])

  // Re-anchor to bottom when revert boundaries change or visible count adjusts
  useEffect(() => {
    if (revertMessageId !== prevRevertMessageIdRef.current) {
      prevRevertMessageIdRef.current = revertMessageId || null
      if (containerRef.current) {
        isAutoScrollEnabled.current = true
        scrollToBottom('smooth')
      }
    }
  }, [revertMessageId, scrollToBottom])

  // Adapt scroll position when SessionRevertDock expands or collapses
  useEffect(() => {
    const handleDockResize = () => {
      if (!containerRef.current) return
      requestAnimationFrame(() => {
        if (!containerRef.current) return
        const { scrollTop, scrollHeight, clientHeight } = containerRef.current
        const isNearBottom =
          scrollHeight - scrollTop - clientHeight < 250 || isAutoScrollEnabled.current
        if (isNearBottom) {
          containerRef.current.scrollTop = containerRef.current.scrollHeight
        }
      })
    }
    window.addEventListener('session-dock-resized', handleDockResize)
    return () => window.removeEventListener('session-dock-resized', handleDockResize)
  }, [])

  // Container resize observer: seamlessly adapt scroll when container height changes
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const ro = new ResizeObserver(() => {
      if (isAutoScrollEnabled.current) {
        container.scrollTop = container.scrollHeight
      }
    })
    ro.observe(container)
    return () => ro.disconnect()
  }, [])

  return {
    containerRef,
    showScrollBottom,
    handleScroll,
    handleScrollBottomClick,
    handleScrollToRecentUserMessage,
    handleScrollToNextUserMessage,
    handleScrollToTop,
    handleScrollToAbsoluteBottom,
    handleJumpToUserIndex,
  }
}
