import { useState, useEffect, useRef, useCallback } from 'react'
import type { PromptAttachment } from '../../types/opencode'
import {
  clearStoredPromptDraft,
  getStoredPromptDraft,
  saveStoredPromptDraft,
  type SavedPromptDraft,
} from '../../utils/prompt-draft'
import { normalizePromptAttachments } from '../../utils/prompt-attachments'
import type { PromptModelRef } from './prompt-input-helpers'

interface UsePromptDraftPersistenceParams {
  currentSessionId: string
  currentSessionIdRef: React.MutableRefObject<string>
  text: string
  attachments: PromptAttachment[]
  textRef: React.MutableRefObject<string>
  attachmentsRef: React.MutableRefObject<PromptAttachment[]>
  selectedModelRef: React.MutableRefObject<PromptModelRef>
  selectedAgentRef: React.MutableRefObject<string>
  textareaRef: React.RefObject<HTMLTextAreaElement | null>
  setText: (next: string) => void
  replaceAttachments: (next: PromptAttachment[]) => void
  onRestoreDraftMeta: (sessionId: string, stored: SavedPromptDraft) => void
}

/**
 * Owns session-scoped composer draft persistence: session-switch flush/restore,
 * 5s periodic autosave, 1s debounced save, and synchronous unload flush.
 */
export function usePromptDraftPersistence({
  currentSessionId,
  currentSessionIdRef,
  text,
  attachments,
  textRef,
  attachmentsRef,
  selectedModelRef,
  selectedAgentRef,
  textareaRef,
  setText,
  replaceAttachments,
  onRestoreDraftMeta,
}: UsePromptDraftPersistenceParams) {
  const [isDraftSaved, setIsDraftSaved] = useState(false)
  const prevSessionIdRef = useRef<string | null>(null)
  const isInitialDraftLoadedRef = useRef(false)
  const onRestoreDraftMetaRef = useRef(onRestoreDraftMeta)
  onRestoreDraftMetaRef.current = onRestoreDraftMeta

  const persistDraftSnapshot = useCallback(
    (overrides?: {
      sessionId?: string
      text?: string
      attachments?: PromptAttachment[]
      model?: PromptModelRef
      agent?: string
      updateSavedIndicator?: boolean
    }) => {
      const sid = overrides?.sessionId ?? currentSessionIdRef.current
      const curText = overrides?.text ?? textRef.current
      const curAtts = overrides?.attachments ?? attachmentsRef.current
      const candidateModel = overrides?.model ?? selectedModelRef.current
      const curModel = candidateModel?.modelID ? candidateModel : undefined
      const curAgent = overrides?.agent ?? selectedAgentRef.current

      if (curText.trim() || (curAtts && curAtts.length > 0) || curModel || overrides?.agent) {
        saveStoredPromptDraft(sid, {
          text: curText,
          attachments: curAtts,
          model: curModel,
          agent: curAgent,
        })
        if (overrides?.updateSavedIndicator) {
          setIsDraftSaved(Boolean(curText.trim() || (curAtts && curAtts.length > 0)))
        }
      } else {
        clearStoredPromptDraft(sid)
        if (overrides?.updateSavedIndicator) {
          setIsDraftSaved(false)
        }
      }
    },
    [attachmentsRef, currentSessionIdRef, selectedAgentRef, selectedModelRef, textRef]
  )

  const clearCurrentDraft = useCallback(() => {
    clearStoredPromptDraft(currentSessionIdRef.current)
    setIsDraftSaved(false)
  }, [currentSessionIdRef])

  // Restore draft when session changes (or on initial mount)
  useEffect(() => {
    // If switching between sessions after initial load, flush outgoing draft first
    if (
      isInitialDraftLoadedRef.current &&
      prevSessionIdRef.current &&
      prevSessionIdRef.current !== currentSessionId
    ) {
      saveStoredPromptDraft(prevSessionIdRef.current, {
        text: textRef.current,
        attachments: attachmentsRef.current,
        model: selectedModelRef.current.modelID ? selectedModelRef.current : undefined,
        agent: selectedAgentRef.current,
      })
    }

    const stored = getStoredPromptDraft(currentSessionId)
    if (stored) {
      const normalizedAtts = normalizePromptAttachments(stored.attachments || [])
      setText(stored.text)
      replaceAttachments(normalizedAtts)
      setIsDraftSaved(Boolean(stored.text.trim() || normalizedAtts.length > 0))
      onRestoreDraftMetaRef.current(currentSessionId, stored)
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.style.height = 'auto'
          textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 180)}px`
        }
      })
    } else if (isInitialDraftLoadedRef.current) {
      setText('')
      replaceAttachments([])
      setIsDraftSaved(false)
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto'
      }
    }

    prevSessionIdRef.current = currentSessionId
    isInitialDraftLoadedRef.current = true
  }, [
    attachmentsRef,
    currentSessionId,
    replaceAttachments,
    selectedAgentRef,
    selectedModelRef,
    setText,
    textRef,
    textareaRef,
  ])

  // Periodic autosave loop: saves every 5 seconds continuously while editing
  useEffect(() => {
    const autosaveTimer = setInterval(() => {
      persistDraftSnapshot({ updateSavedIndicator: true })
    }, 5000)

    return () => clearInterval(autosaveTimer)
  }, [persistDraftSnapshot])

  // Debounced autosave (1s) after typing or attachment change
  useEffect(() => {
    if (!isInitialDraftLoadedRef.current) return

    const debounceTimer = setTimeout(() => {
      persistDraftSnapshot({ text, attachments, updateSavedIndicator: true })
    }, 1000)

    return () => clearTimeout(debounceTimer)
  }, [text, attachments, persistDraftSnapshot])

  // Synchronous flush before page unload / F5 refresh / tab close
  useEffect(() => {
    const flushDraft = () => {
      persistDraftSnapshot({ updateSavedIndicator: false })
    }

    window.addEventListener('beforeunload', flushDraft)
    window.addEventListener('pagehide', flushDraft)
    return () => {
      window.removeEventListener('beforeunload', flushDraft)
      window.removeEventListener('pagehide', flushDraft)
      flushDraft()
    }
  }, [persistDraftSnapshot])

  return {
    isDraftSaved,
    persistDraftSnapshot,
    clearCurrentDraft,
  }
}
