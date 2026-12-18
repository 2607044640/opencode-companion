import {
  useState,
  useEffect,
  useRef,
  useCallback,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
} from 'react'
import type { Message, PromptAttachment } from '../../types/opencode'
import type { ComposerEditorHandle } from './ComposerEditor'
import { categorizeDroppedFiles, formatFileMentions, hasFilePayload } from './drag-drop'
import {
  allocateNextQuoteId,
  createQuoteAttachment,
  formatQuoteTag,
  insertQuoteMentionIntoText,
  isQuoteAttachment,
} from '../../utils/quote'
import {
  inlineQuoteAttachmentInText,
  pruneRemovedQuoteAttachments,
  removeQuoteTagFromText,
  resolveQuoteAttachmentId,
} from '../../utils/quote-composer'
import {
  createPastedAttachment,
  insertPastedSnippetPlaceholder,
  shouldConvertToPastedSnippet,
} from '../../utils/pasted-snippets'
import {
  matchCopiedUserInput,
  mergePastedUserInputAttachments,
} from '../../utils/copied-user-input'
import {
  createImageAttachment,
  normalizePromptAttachments,
} from '../../utils/prompt-attachments'

interface UsePromptAttachmentsParams {
  textRef: React.MutableRefObject<string>
  setText: React.Dispatch<React.SetStateAction<string>>
  editorRef: React.RefObject<ComposerEditorHandle | null>
  messages?: Message[]
  paneScope: 'main' | 'side'
}

/**
 * Single owner for composer attachments (images, pasted snippets, quotes) and all
 * ingestion channels: clipboard paste, copied-message restore, file picker, drag-drop, and quotes.
 * Preserves the `processingImageCount` concurrency counter and guarantees unique attachment IDs.
 */
export function usePromptAttachments({
  textRef,
  setText,
  editorRef,
  messages,
  paneScope,
}: UsePromptAttachmentsParams) {
  const [attachments, setAttachmentsState] = useState<PromptAttachment[]>([])
  const [processingImageCount, setProcessingImageCount] = useState<number>(0)
  const [isDragging, setIsDragging] = useState(false)
  const dragCounterRef = useRef<number>(0)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const attachmentsRef = useRef(attachments)

  useEffect(() => {
    attachmentsRef.current = attachments
  }, [attachments])

  const replaceAttachments = useCallback((next?: ReadonlyArray<PromptAttachment> | null) => {
    const normalized = normalizePromptAttachments(next)
    attachmentsRef.current = normalized
    setAttachmentsState(normalized)
  }, [])

  const removeAttachmentByKey = useCallback((key: string) => {
    setAttachmentsState((prev) => prev.filter((a) => (a.id || a.pastedId) !== key))
  }, [])

  const updateAttachmentContentByKey = useCallback((key: string, newContent: string) => {
    setAttachmentsState((prev) =>
      prev.map((a) => ((a.id || a.pastedId) === key ? { ...a, content: newContent } : a))
    )
  }, [])

  const inlineAttachmentToText = useCallback(
    (key: string, content: string) => {
      const target = attachmentsRef.current.find((a) => (a.id || a.pastedId) === key)
      if (target && isQuoteAttachment(target)) {
        const quoteTag = formatQuoteTag(resolveQuoteAttachmentId(target))
        setText((prev) => inlineQuoteAttachmentInText(prev, quoteTag, content))
      } else {
        setText((prev) => (prev.trim() ? `${prev}\n${content}` : content))
      }
      setAttachmentsState((prev) => prev.filter((a) => (a.id || a.pastedId) !== key))
    },
    [setText]
  )

  const focusCursorSoon = useCallback(
    (position: number) => {
      editorRef.current?.focusAtOffset(position)
    },
    [editorRef]
  )

  const removeQuoteChipByKey = useCallback(
    (key: string, quoteTag: string) => {
      const currentText = textRef.current || ''
      const { newText, newCursor } = removeQuoteTagFromText(currentText, quoteTag)
      setText(newText)
      setAttachmentsState((prev) => prev.filter((a) => (a.id || a.pastedId) !== key))
      focusCursorSoon(newCursor)
    },
    [focusCursorSoon, setText, textRef]
  )

  const removeQuoteAtomicByKey = useCallback(
    (key: string, nextText: string, nextCursor: number) => {
      setText(nextText)
      setAttachmentsState((prev) => prev.filter((a) => (a.id || a.pastedId) !== key))
      focusCursorSoon(nextCursor)
    },
    [focusCursorSoon, setText]
  )

  const syncPrunedQuotes = useCallback((prevText: string, nextText: string) => {
    setAttachmentsState((prev) => pruneRemovedQuoteAttachments(prevText, nextText, prev))
  }, [])

  // Handle incoming quote selection (@[Quote])
  const handleQuoteText = useCallback(
    (quoteContent: string) => {
      const trimmed = (quoteContent || '').trim()
      if (!trimmed) return

      const currentText = textRef.current || ''
      const currentAtts = attachmentsRef.current || []

      const quoteId = allocateNextQuoteId(currentText, currentAtts)
      const quoteTag = formatQuoteTag(quoteId)
      const quoteAtt = createQuoteAttachment(trimmed, currentAtts, quoteId, currentText)

      setAttachmentsState((prev) => [...prev, quoteAtt])

      const cursorPos = editorRef.current?.getSelectionRange().start ?? currentText.length
      const { newText, newCursor } = insertQuoteMentionIntoText(currentText, quoteTag, cursorPos)

      setText(newText)
      focusCursorSoon(newCursor)
    },
    [editorRef, focusCursorSoon, setText, textRef]
  )

  useEffect(() => {
    const handleQuoteEvent = (e: Event) => {
      const custom = e as CustomEvent<{ text?: string; targetPane?: string }>
      if ((custom.detail?.targetPane || 'main') !== paneScope) return
      if (custom.detail?.text) {
        handleQuoteText(custom.detail.text)
      }
    }
    window.addEventListener('companion:quote-selection', handleQuoteEvent)
    return () => window.removeEventListener('companion:quote-selection', handleQuoteEvent)
  }, [handleQuoteText, paneScope])

  // Clipboard / File / Drop Image Ingestion Handler (M4)
  const processImageFile = useCallback((file: File, seenBatchKeys?: Set<string>) => {
    setProcessingImageCount((prev) => prev + 1)
    const reader = new FileReader()
    reader.onload = (event) => {
      const dataUrl = event.target?.result as string
      if (dataUrl) {
        const attachmentName = file.name || 'image.png'
        const dedupeKey = `${attachmentName}:${dataUrl}`
        if (!seenBatchKeys || !seenBatchKeys.has(dedupeKey)) {
          seenBatchKeys?.add(dedupeKey)
          const imageAttachment = createImageAttachment({
            name: attachmentName,
            mime: file.type || 'image/png',
            url: dataUrl,
          })
          setAttachmentsState((prev) => [...prev, imageAttachment])
        }
      }
      setProcessingImageCount((prev) => Math.max(0, prev - 1))
    }
    reader.onerror = (err) => {
      console.error('FileReader error reading image attachment:', err)
      setProcessingImageCount((prev) => Math.max(0, prev - 1))
    }
    reader.readAsDataURL(file)
  }, [])

  const handlePaste = useCallback(
    (e: ClipboardEvent<HTMLElement>) => {
      const items = e.clipboardData?.items
      if (items) {
        let hasImage = false
        const seenBatchKeys = new Set<string>()
        for (let i = 0; i < items.length; i++) {
          const item = items[i]
          if (item.type.startsWith('image/')) {
            hasImage = true
            const file = item.getAsFile()
            if (file) {
              processImageFile(file, seenBatchKeys)
            }
          }
        }
        if (hasImage) {
          e.preventDefault()
          return
        }
      }

      const pastedText = e.clipboardData?.getData('text/plain') || ''
      if (!pastedText) return

      const currentText = textRef.current
      const currentAttachments = attachmentsRef.current

      // 1. Detect if the user copied an exact userinput turn with attachments (p1, images, quotes)
      const copiedMatch = matchCopiedUserInput(pastedText, messages)
      if (copiedMatch && copiedMatch.attachments.length > 0) {
        e.preventDefault()

        const sel = editorRef.current?.getSelectionRange()
        const selStart = sel?.start ?? currentText.length
        const selEnd = sel?.end ?? currentText.length

        const { attachments: mergedAttachments, text: textToInsert } =
          mergePastedUserInputAttachments(
            copiedMatch.attachments,
            currentAttachments,
            copiedMatch.text ?? pastedText
          )

        const before = currentText.slice(0, selStart)
        const after = currentText.slice(selEnd)
        const newText = `${before}${textToInsert}${after}`
        const newCursorPosition = before.length + textToInsert.length

        setText(newText)
        replaceAttachments(mergedAttachments)
        focusCursorSoon(newCursorPosition)
        return
      }

      // 2. Convert long plain text pastes into numbered PASTED snippet cards (p1, p2...)
      if (shouldConvertToPastedSnippet(pastedText)) {
        e.preventDefault()
        const newAttachment = createPastedAttachment(pastedText, currentAttachments)
        setAttachmentsState((prev) => [...prev, newAttachment])

        const sel = editorRef.current?.getSelectionRange()
        const selStart = sel?.start ?? currentText.length
        const selEnd = sel?.end ?? currentText.length

        const { newText, newCursorPosition } = insertPastedSnippetPlaceholder(
          currentText,
          newAttachment.pastedId || 'p1',
          selStart,
          selEnd
        )

        setText(newText)
        focusCursorSoon(newCursorPosition)
      }
    },
    [editorRef, focusCursorSoon, messages, processImageFile, replaceAttachments, setText, textRef]
  )

  const handleFileSelect = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files
      if (!files) return
      Array.from(files).forEach((file) => {
        if (file.type.startsWith('image/')) {
          processImageFile(file)
        }
      })
      e.target.value = ''
    },
    [processImageFile]
  )

  const handleDragEnter = useCallback((e: DragEvent) => {
    if (!hasFilePayload(e.dataTransfer)) return
    e.preventDefault()
    e.stopPropagation()
    dragCounterRef.current += 1
    if (dragCounterRef.current === 1) {
      setIsDragging(true)
    }
  }, [])

  const handleDragOver = useCallback((e: DragEvent) => {
    if (!hasFilePayload(e.dataTransfer)) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'copy'
  }, [])

  const handleDragLeave = useCallback((e: DragEvent) => {
    if (!hasFilePayload(e.dataTransfer)) return
    e.preventDefault()
    e.stopPropagation()
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1)
    if (dragCounterRef.current === 0) {
      setIsDragging(false)
    }
  }, [])

  const handleDrop = useCallback(
    (e: DragEvent) => {
      if (!hasFilePayload(e.dataTransfer)) return
      e.preventDefault()
      e.stopPropagation()
      dragCounterRef.current = 0
      setIsDragging(false)

      const rawFiles = e.dataTransfer.files
      if (!rawFiles || rawFiles.length === 0) return

      const { imageFiles, otherFiles } = categorizeDroppedFiles(rawFiles)

      // 1. Process image files into thumbnail attachments
      imageFiles.forEach((imgFile) => {
        processImageFile(imgFile)
      })

      // 2. Process other files (logs, code, docs) into @file mentions
      if (otherFiles.length > 0) {
        const currentText = textRef.current
        const cursor = editorRef.current?.getSelectionRange().start ?? currentText.length
        const { newText, newCursorPosition } = formatFileMentions(otherFiles, currentText, cursor)
        setText(newText)
        focusCursorSoon(newCursorPosition)
      }
    },
    [editorRef, focusCursorSoon, processImageFile, setText, textRef]
  )

  return {
    attachments,
    attachmentsRef,
    replaceAttachments,
    removeAttachmentByKey,
    removeQuoteChipByKey,
    removeQuoteAtomicByKey,
    syncPrunedQuotes,
    updateAttachmentContentByKey,
    inlineAttachmentToText,
    isProcessingImage: processingImageCount > 0,
    isDragging,
    fileInputRef,
    handlePaste,
    handleFileSelect,
    handleDragEnter,
    handleDragOver,
    handleDragLeave,
    handleDrop,
  }
}
