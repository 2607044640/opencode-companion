import {
  forwardRef,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type ClipboardEvent,
  type CompositionEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react'
import type { PromptAttachment } from '../../types/opencode'
import { getQuoteStats } from '../../utils/quote'
import {
  buildComposerSegments,
  buildQuoteAttachmentSignature,
  computeDomOffsetFromPoint,
  deleteQuoteRangeCleanly,
  findAdjacentQuoteTagForDeletion,
  formatQuoteInlinePreview,
  getQuoteAttachmentKey,
  QUOTE_OPEN_ICON_PATH,
  serializeDomNodesToText,
} from '../../utils/quote-composer'

export interface ComposerEditorHandle {
  focus: () => void
  getSelectionRange: () => { start: number; end: number }
  setSelectionRange: (start: number, end: number) => void
  focusAtOffset: (start: number, end?: number) => void
}

interface ComposerEditorProps {
  text: string
  attachments: PromptAttachment[]
  placeholder: string
  isZh: boolean
  isComposingRef: React.MutableRefObject<boolean>
  isIMEActiveCheck: (e: KeyboardEvent<HTMLElement>) => boolean
  isNewLineShortcut: (e: KeyboardEvent<HTMLElement>) => boolean
  onTextChange: (nextText: string, cursor: number) => void
  onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void
  onCompositionStart: (e: CompositionEvent<HTMLDivElement>) => void
  onCompositionEnd: (e: CompositionEvent<HTMLDivElement>) => void
  onPaste: (e: ClipboardEvent<HTMLDivElement>) => void
  onInspectQuote: (attachmentKey: string) => void
  onRemoveQuote: (attachmentKey: string, quoteTag: string) => void
  onRemoveQuoteAtomic: (attachmentKey: string, nextText: string, nextCursor: number) => void
}

const SVG_NS = 'http://www.w3.org/2000/svg'

function createOpeningQuoteSvgIcon(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', 'currentColor')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('class', 'w-3 h-3 text-sky-400 shrink-0')

  const path = document.createElementNS(SVG_NS, 'path')
  path.setAttribute('d', QUOTE_OPEN_ICON_PATH)
  svg.appendChild(path)
  return svg
}

function createCloseSvgIcon(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '2.4')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('class', 'w-2.5 h-2.5')

  const line1 = document.createElementNS(SVG_NS, 'path')
  line1.setAttribute('d', 'M18 6 6 18')
  const line2 = document.createElementNS(SVG_NS, 'path')
  line2.setAttribute('d', 'm6 6 12 12')
  svg.appendChild(line1)
  svg.appendChild(line2)
  return svg
}

function readDomSelectionOffsets(root: HTMLElement): { start: number; end: number } | null {
  const sel = window.getSelection()
  if (!sel || sel.rangeCount === 0) return null
  const range = sel.getRangeAt(0)
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
    return null
  }
  const a = computeDomOffsetFromPoint(root, range.startContainer, range.startOffset)
  const b = range.collapsed
    ? a
    : computeDomOffsetFromPoint(root, range.endContainer, range.endOffset)
  return a <= b ? { start: a, end: b } : { start: b, end: a }
}

function resolveDomPointForOffset(
  root: HTMLElement,
  target: number
): { node: Node; offset: number } {
  let acc = 0
  const children = root.childNodes

  for (let i = 0; i < children.length; i++) {
    const child = children[i]
    if (child.nodeType === Node.TEXT_NODE) {
      const len = (child.textContent || '').length
      if (target <= acc + len) {
        return { node: child, offset: Math.max(0, target - acc) }
      }
      acc += len
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      const el = child as HTMLElement
      const quoteTag = el.getAttribute('data-quote-tag')
      if (quoteTag) {
        const len = quoteTag.length
        if (target <= acc + Math.floor(len / 2)) {
          return { node: root, offset: i }
        }
        if (target <= acc + len) {
          return { node: root, offset: i + 1 }
        }
        acc += len
      } else if (el.tagName === 'BR') {
        if (el.getAttribute('data-sentinel') === 'true') {
          return { node: root, offset: i }
        }
        if (target <= acc) {
          return { node: root, offset: i }
        }
        acc += 1
        if (target === acc) {
          const next = children[i + 1]
          if (next && next.nodeType === Node.TEXT_NODE) {
            return { node: next, offset: 0 }
          }
          return { node: root, offset: i + 1 }
        }
      }
    }
  }

  let endIdx = children.length
  const last = children[children.length - 1]
  if (
    last &&
    last.nodeType === Node.ELEMENT_NODE &&
    (last as HTMLElement).getAttribute('data-sentinel') === 'true'
  ) {
    endIdx = Math.max(0, children.length - 1)
  }
  return { node: root, offset: endIdx }
}

function setDomSelectionOffsets(root: HTMLElement, start: number, end: number): void {
  const sel = window.getSelection()
  if (!sel) return
  const p1 = resolveDomPointForOffset(root, Math.max(0, start))
  const p2 = start === end ? p1 : resolveDomPointForOffset(root, Math.max(0, end))
  const range = document.createRange()
  range.setStart(p1.node, p1.offset)
  range.setEnd(p2.node, p2.offset)
  sel.removeAllRanges()
  sel.addRange(range)
}

export const ComposerEditor = forwardRef<ComposerEditorHandle, ComposerEditorProps>(
  function ComposerEditor(
    {
      text,
      attachments,
      placeholder,
      isZh,
      isComposingRef,
      isIMEActiveCheck,
      isNewLineShortcut,
      onTextChange,
      onKeyDown,
      onCompositionStart,
      onCompositionEnd,
      onPaste,
      onInspectQuote,
      onRemoveQuote,
      onRemoveQuoteAtomic,
    },
    ref
  ) {
    const editorRef = useRef<HTMLDivElement>(null)
    const lastSyncedRef = useRef<{ text: string; quoteSig: string }>({
      text: '__uninitialized__',
      quoteSig: '',
    })
    const pendingSelectionRef = useRef<{ start: number; end: number; focus: boolean } | null>(null)
    const lastSelectionRef = useRef<{ start: number; end: number } | null>(null)
    const quoteSig = buildQuoteAttachmentSignature(attachments)

    const rememberSelection = () => {
      const root = editorRef.current
      if (!root) return
      const live = readDomSelectionOffsets(root)
      if (live) {
        lastSelectionRef.current = live
      }
    }

    const getEffectiveSelection = useCallback((): { start: number; end: number } => {
      const root = editorRef.current
      if (root) {
        const live = readDomSelectionOffsets(root)
        if (live) {
          lastSelectionRef.current = live
          return live
        }
      }
      if (lastSelectionRef.current) {
        const max = text.length
        return {
          start: Math.max(0, Math.min(lastSelectionRef.current.start, max)),
          end: Math.max(0, Math.min(lastSelectionRef.current.end, max)),
        }
      }
      return { start: text.length, end: text.length }
    }, [text])

    useImperativeHandle(
      ref,
      () => ({
        focus: () => {
          editorRef.current?.focus()
        },
        getSelectionRange: () => getEffectiveSelection(),
        setSelectionRange: (start: number, end: number) => {
          pendingSelectionRef.current = { start, end, focus: false }
          lastSelectionRef.current = { start, end }
          if (
            editorRef.current &&
            lastSyncedRef.current.text === text &&
            lastSyncedRef.current.quoteSig === quoteSig
          ) {
            setDomSelectionOffsets(editorRef.current, start, end)
            pendingSelectionRef.current = null
          }
        },
        focusAtOffset: (start: number, end?: number) => {
          const resolvedEnd = typeof end === 'number' ? end : start
          pendingSelectionRef.current = { start, end: resolvedEnd, focus: true }
          lastSelectionRef.current = { start, end: resolvedEnd }
          if (
            editorRef.current &&
            lastSyncedRef.current.text === text &&
            lastSyncedRef.current.quoteSig === quoteSig
          ) {
            editorRef.current.focus()
            setDomSelectionOffsets(editorRef.current, start, resolvedEnd)
            pendingSelectionRef.current = null
          }
        },
      }),
      [getEffectiveSelection, quoteSig, text]
    )

    useLayoutEffect(() => {
      const root = editorRef.current
      if (!root) return
      if (isComposingRef.current) return

      const needsRebuild =
        lastSyncedRef.current.text !== text || lastSyncedRef.current.quoteSig !== quoteSig

      if (needsRebuild) {
        const hadFocus = document.activeElement === root
        const prevOffsets = hadFocus ? readDomSelectionOffsets(root) : null

        const frag = document.createDocumentFragment()
        const segments = buildComposerSegments(text, attachments)

        segments.forEach((seg, segIdx) => {
          if (seg.type === 'text') {
            const lines = seg.text.split('\n')
            lines.forEach((line, lineIdx) => {
              if (line) {
                frag.appendChild(document.createTextNode(line))
              }
              if (lineIdx < lines.length - 1) {
                frag.appendChild(document.createElement('br'))
              }
            })
            return
          }

          const attKey = getQuoteAttachmentKey(seg.attachment, segIdx)
          const preview = formatQuoteInlinePreview(seg.attachment.content || '')
          const stats = getQuoteStats(seg.attachment.content || '')

          const chip = document.createElement('span')
          chip.contentEditable = 'false'
          chip.setAttribute('data-quote-tag', seg.tag)
          chip.setAttribute('data-quote-key', attKey)
          chip.className =
            'inline-flex items-center gap-1 px-1.5 py-[1px] mx-0.5 rounded bg-sky-500/10 hover:bg-sky-500/20 text-sky-400 hover:text-sky-300 align-baseline text-[13px] leading-snug max-w-[280px] cursor-pointer select-none transition-colors group/qchip'
          chip.title = isZh
            ? `${seg.tag} (${stats.lineCount} 行, ${stats.charCount} 字) — 点击查看完整引用，Backspace 或点 × 移除`
            : `${seg.tag} (${stats.lineCount} lines, ${stats.charCount} chars) — Click to view, Backspace or × to remove`

          chip.appendChild(createOpeningQuoteSvgIcon())

          const label = document.createElement('span')
          label.className = 'truncate'
          label.textContent = preview || seg.tag
          chip.appendChild(label)

          const removeBtn = document.createElement('button')
          removeBtn.type = 'button'
          removeBtn.setAttribute('data-quote-remove', attKey)
          removeBtn.setAttribute('data-quote-tag', seg.tag)
          removeBtn.className =
            'ml-0.5 p-0.5 rounded opacity-45 group-hover/qchip:opacity-100 text-sky-400/80 hover:text-rose-400 hover:bg-rose-500/15 transition-all shrink-0 cursor-pointer'
          removeBtn.title = isZh ? `移除引用 ${seg.tag}` : `Remove quote ${seg.tag}`
          removeBtn.setAttribute(
            'aria-label',
            isZh ? `移除引用 ${seg.tag}` : `Remove quote ${seg.tag}`
          )
          removeBtn.appendChild(createCloseSvgIcon())
          chip.appendChild(removeBtn)

          frag.appendChild(chip)
        })

        if (text.endsWith('\n')) {
          const sentinel = document.createElement('br')
          sentinel.setAttribute('data-sentinel', 'true')
          frag.appendChild(sentinel)
        }

        root.replaceChildren(frag)
        lastSyncedRef.current = { text, quoteSig }

        if (pendingSelectionRef.current) {
          const { start, end, focus } = pendingSelectionRef.current
          pendingSelectionRef.current = null
          if (focus) root.focus()
          setDomSelectionOffsets(root, start, end)
          lastSelectionRef.current = { start, end }
        } else if (hadFocus && prevOffsets) {
          setDomSelectionOffsets(root, prevOffsets.start, prevOffsets.end)
          lastSelectionRef.current = prevOffsets
        }
      } else if (pendingSelectionRef.current) {
        const { start, end, focus } = pendingSelectionRef.current
        pendingSelectionRef.current = null
        if (focus) root.focus()
        setDomSelectionOffsets(root, start, end)
        lastSelectionRef.current = { start, end }
      }
    }, [attachments, isComposingRef, isZh, quoteSig, text])

    const handleInput = () => {
      const root = editorRef.current
      if (!root) return
      const serialized = serializeDomNodesToText(root)
      // Clean Chromium's leftover bare <br> when the editor becomes completely empty
      if (serialized === '' && !isComposingRef.current && root.childNodes.length > 0) {
        root.replaceChildren()
      }
      const offsets = readDomSelectionOffsets(root)
      const cursor = offsets ? offsets.end : serialized.length
      lastSelectionRef.current = offsets || { start: cursor, end: cursor }
      lastSyncedRef.current = { text: serialized, quoteSig }
      onTextChange(serialized, cursor)
    }

    const handleEditorKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
      if (isIMEActiveCheck(e)) {
        return
      }

      if ((e.key === 'Backspace' || e.key === 'Delete') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const root = editorRef.current
        const sel = root ? readDomSelectionOffsets(root) : null
        if (sel && sel.start === sel.end) {
          const direction = e.key === 'Backspace' ? 'backward' : 'forward'
          const hit = findAdjacentQuoteTagForDeletion(text, sel.start, direction, attachments)
          if (hit) {
            e.preventDefault()
            const { newText, newCursor } = deleteQuoteRangeCleanly(text, hit.start, hit.end)
            pendingSelectionRef.current = { start: newCursor, end: newCursor, focus: true }
            onRemoveQuoteAtomic(hit.key, newText, newCursor)
            return
          }
        }
      }

      onKeyDown(e)
      if (e.defaultPrevented) return

      if (isNewLineShortcut(e)) {
        e.preventDefault()
        const { start, end } = getEffectiveSelection()
        const nextText = `${text.slice(0, start)}\n${text.slice(end)}`
        const nextCursor = start + 1
        pendingSelectionRef.current = { start: nextCursor, end: nextCursor, focus: true }
        onTextChange(nextText, nextCursor)
      }
    }

    const handleEditorCopy = (e: ClipboardEvent<HTMLDivElement>) => {
      const root = editorRef.current
      if (!root) return
      const sel = readDomSelectionOffsets(root)
      if (!sel || sel.start === sel.end) return

      const canonical = text.slice(sel.start, sel.end)
      e.preventDefault()
      e.clipboardData.setData('text/plain', canonical)
    }

    const handleEditorCut = (e: ClipboardEvent<HTMLDivElement>) => {
      const root = editorRef.current
      if (!root) return
      const sel = readDomSelectionOffsets(root)
      if (!sel || sel.start === sel.end) return

      const canonical = text.slice(sel.start, sel.end)
      e.preventDefault()
      e.clipboardData.setData('text/plain', canonical)
      const nextText = `${text.slice(0, sel.start)}${text.slice(sel.end)}`
      pendingSelectionRef.current = { start: sel.start, end: sel.start, focus: true }
      onTextChange(nextText, sel.start)
    }

    const handleEditorPaste = (e: ClipboardEvent<HTMLDivElement>) => {
      onPaste(e)
      if (e.defaultPrevented) return

      const plainText = e.clipboardData?.getData('text/plain')
      if (!plainText) return

      e.preventDefault()
      const { start, end } = getEffectiveSelection()
      const nextText = `${text.slice(0, start)}${plainText}${text.slice(end)}`
      const nextCursor = start + plainText.length
      pendingSelectionRef.current = { start: nextCursor, end: nextCursor, focus: true }
      onTextChange(nextText, nextCursor)
    }

    const handleEditorMouseDown = (e: MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null
      if (target?.closest('[data-quote-key]')) {
        e.preventDefault()
      }
    }

    const handleEditorClick = (e: MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null
      if (!target) return

      const removeTarget = target.closest('[data-quote-remove]') as HTMLElement | null
      if (removeTarget) {
        e.stopPropagation()
        const key = removeTarget.getAttribute('data-quote-remove') || ''
        const tag = removeTarget.getAttribute('data-quote-tag') || ''
        if (key) {
          onRemoveQuote(key, tag)
        }
        return
      }

      const chipTarget = target.closest('[data-quote-key]') as HTMLElement | null
      if (chipTarget) {
        e.stopPropagation()
        const key = chipTarget.getAttribute('data-quote-key') || ''
        if (key) {
          onInspectQuote(key)
        }
      }
    }

    return (
      <div className="relative w-full">
        {!text && (
          <div
            aria-hidden="true"
            className="pointer-events-none select-none absolute inset-0 px-4 pt-3.5 pb-2 text-sm text-zinc-500 leading-relaxed font-sans truncate"
          >
            {placeholder}
          </div>
        )}
        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label={placeholder}
          data-composer-input="true"
          spellCheck={false}
          onInput={handleInput}
          onKeyDown={handleEditorKeyDown}
          onKeyUp={rememberSelection}
          onMouseUp={rememberSelection}
          onBlur={rememberSelection}
          onCompositionStart={onCompositionStart}
          onCompositionEnd={(e) => {
            onCompositionEnd(e)
            handleInput()
          }}
          onCopy={handleEditorCopy}
          onCut={handleEditorCut}
          onPaste={handleEditorPaste}
          onMouseDown={handleEditorMouseDown}
          onClick={handleEditorClick}
          className="w-full min-h-[44px] max-h-48 overflow-y-auto bg-transparent text-sm text-zinc-100 px-4 pt-3.5 pb-2 focus:outline-none leading-relaxed font-sans whitespace-pre-wrap break-words select-text"
        />
      </div>
    )
  }
)
