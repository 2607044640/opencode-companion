import { useState, useCallback, useMemo, useRef, useEffect } from 'react'
import type { Message, Session } from '../../types/opencode'
import { extractDraftFromMessage } from '../../utils/draft'
import { useI18n, revertErrorText } from '../../utils/i18n'
import {
  previewRevert,
  RevertApiError,
  type RevertConflictPolicy,
  type RevertMode,
  type RevertPlan,
} from '../../services/revert-api'
import type { PromptAttachment } from '../../hooks/useChatStream'

const FILE_EDIT_REVERT_TOOLS = new Set([
  'edit',
  'write',
  'patch',
  'apply_patch',
  'create_file',
  'edit_file',
  'write_file',
  'modify_file',
  'file_editor',
  'str_replace_editor',
  'apply_diff',
  'save_file',
])

function hasFileEditToolCallsSince(messages: Message[], targetMessageId: string): boolean {
  const startIndex = messages.findIndex((m) => m.info.id === targetMessageId)
  if (startIndex < 0) return false
  for (let i = startIndex; i < messages.length; i++) {
    for (const part of messages[i].parts || []) {
      if (part.type !== 'tool') continue
      const toolName =
        String((part as { tool?: unknown }).tool || '')
          .toLowerCase()
          .split(/[./:]/)
          .pop() || ''
      if (toolName && FILE_EDIT_REVERT_TOOLS.has(toolName)) return true
    }
  }
  return false
}

// Parameters for managing revert preview loading, confirm undo modal flow, and file recovery.
export interface UseTimelineRevertFlowParams {
  activeSession?: Session | null
  messages: Message[]
  isReverting?: boolean
  onRevertToMessage?: (
    messageId: string,
    options?: {
      mode?: RevertMode
      planId?: string
      sessionIds?: string[]
      since?: number
      onConflict?: RevertConflictPolicy
    }
  ) => Promise<any>
  onUnrevert?: (options?: { filesOnly?: boolean }) => Promise<any>
  onDraftInject?: (draft: {
    text: string
    attachments?: PromptAttachment[]
    timestamp: number
  }) => void
}

// Manages revert preview loading, confirm undo modal state, execution with draft injection, and file recovery.
export function useTimelineRevertFlow({
  activeSession,
  messages,
  isReverting,
  onRevertToMessage,
  onUnrevert,
  onDraftInject,
}: UseTimelineRevertFlowParams) {
  const { tr } = useI18n()
  const [isConfirmUndoOpen, setIsConfirmUndoOpen] = useState(false)
  const [confirmTargetMessageId, setConfirmTargetMessageId] = useState<string | null>(null)
  const [revertPlan, setRevertPlan] = useState<RevertPlan | null>(null)
  const [loadingDiff, setLoadingDiff] = useState(false)
  const [revertError, setRevertError] = useState<string | null>(null)
  const [previewFailed, setPreviewFailed] = useState(false)
  const [recoveryAvailable, setRecoveryAvailable] = useState(false)
  const [recoveryLoading, setRecoveryLoading] = useState(false)
  const previewSeqRef = useRef(0)
  const currentSessionId = activeSession?.id ?? null
  const [trackedSessionId, setTrackedSessionId] = useState<string | null>(currentSessionId)

  // Reset undo modal & preview state immediately when switching sessions
  if (trackedSessionId !== currentSessionId) {
    setTrackedSessionId(currentSessionId)
    setLoadingDiff(false)
    if (!isReverting) {
      setIsConfirmUndoOpen(false)
      setConfirmTargetMessageId(null)
      setRevertPlan(null)
      setRevertError(null)
      setPreviewFailed(false)
      setRecoveryAvailable(false)
    }
  }

  // Invalidate any in-flight preview request when switching sessions or unmounting
  useEffect(() => {
    return () => {
      previewSeqRef.current += 1
    }
  }, [currentSessionId])

  const handleInitiateRevert = useCallback(
    async (messageId: string) => {
      const seq = ++previewSeqRef.current
      console.log(`[Revert:UI] User initiated revert on message: ${messageId}`)
      setConfirmTargetMessageId(messageId)
      setIsConfirmUndoOpen(true)
      setLoadingDiff(true)
      setRevertPlan(null)
      setRevertError(null)
      setPreviewFailed(false)
      setRecoveryAvailable(false)

      try {
        const target = messages.find((message) => message.info.id === messageId)
        if (!activeSession?.id || !target || !Number.isFinite(target.info.time.created)) {
          throw new Error('PREVIEW_UNAVAILABLE')
        }
        try {
          const plan = await previewRevert(activeSession.id, target.info.time.created)
          if (seq !== previewSeqRef.current) return
          setRevertPlan(plan)
        } catch (error) {
          if (seq !== previewSeqRef.current) return
          if (
            error instanceof RevertApiError &&
            error.code === 'NO_RECORD_FOR_TURN' &&
            !hasFileEditToolCallsSince(messages, messageId)
          ) {
            setRevertPlan({
              planId: 'noop',
              sessionId: activeSession.id,
              sessionIds: [activeSession.id],
              since: target.info.time.created,
              files: [],
            })
            setPreviewFailed(false)
            setRevertError(null)
            return
          }
          throw error
        }
      } catch (error) {
        if (seq !== previewSeqRef.current) return
        setRevertPlan(null)
        setPreviewFailed(true)
        setRevertError(
          revertErrorText(error instanceof RevertApiError ? error.code : 'PREVIEW_UNAVAILABLE', tr)
        )
      } finally {
        if (seq === previewSeqRef.current) {
          setLoadingDiff(false)
        }
      }
    },
    [activeSession, messages, tr]
  )

  const handleExecuteRevert = useCallback(
    async (mode: RevertMode, onConflict: RevertConflictPolicy) => {
      if (!confirmTargetMessageId || !onRevertToMessage) {
        console.warn(
          '[Revert:UI] handleExecuteRevert aborted: missing confirmTargetMessageId or onRevertToMessage'
        )
        return
      }

      console.log(`[Revert:UI] Executing revert: targetMsg=${confirmTargetMessageId}, mode=${mode}`)

      // Pre-populate input with target message draft (for modes that revert conversation)
      const targetMsg = messages.find((m) => m.info.id === confirmTargetMessageId)
      if (targetMsg && onDraftInject && mode !== 'code_only') {
        const draft = extractDraftFromMessage(targetMsg)
        onDraftInject({
          text: draft.text,
          attachments: draft.attachments,
          timestamp: Date.now(),
        })
      }

      const res = await onRevertToMessage(confirmTargetMessageId, {
        mode,
        ...(mode !== 'conversation_only' && mode !== 'summarize' && revertPlan
          ? {
              planId: revertPlan.planId,
              sessionIds: revertPlan.sessionIds,
              since: revertPlan.since,
              onConflict,
            }
          : {}),
      })
      console.log('[Revert:UI] onRevertToMessage completed with result:', res)

      if (res?.ok !== false) {
        console.log(`[Revert:UI] Revert succeeded for message: ${confirmTargetMessageId}`)
        setIsConfirmUndoOpen(false)
        setConfirmTargetMessageId(null)
        setRevertError(null)
      } else {
        if (res?.recoveryAvailable) setRecoveryAvailable(true)
        const code = res?.code || res?.error
        if (code === 'PLAN_STALE') setPreviewFailed(true)
        const errorText =
          code === 'PLAN_STALE'
            ? tr(
                '预览已过期，文件未应用。请关闭后重新预览。',
                'The preview is stale; no files were applied. Close and preview again.',
                'Die Vorschau ist veraltet; es wurden keine Dateien angewendet. Schließen und erneut vorschauen.'
              )
            : code === 'CONVERSATION_FAILED_AFTER_FILES'
              ? tr(
                  '文件已恢复，但对话回退失败。可使用“撤销回退”恢复文件。',
                  'Files were restored, but conversation rollback failed. Use “Undo revert” to restore the files.',
                  'Dateien wurden wiederhergestellt, aber der Chat-Rollback ist fehlgeschlagen. Mit „Rollback rückgängig“ lassen sich die Dateien wiederherstellen.'
                )
              : tr('回退失败。', 'Revert failed.', 'Zurücksetzen fehlgeschlagen.')
        setRevertError(code ? revertErrorText(String(code), tr) : errorText)
      }
    },
    [confirmTargetMessageId, onRevertToMessage, messages, onDraftInject, revertPlan, tr]
  )

  const handleRecoverFiles = useCallback(async () => {
    if (!onUnrevert) return
    setRecoveryLoading(true)
    try {
      const result = await onUnrevert({ filesOnly: true })
      if (result?.ok) {
        setRecoveryAvailable(false)
        setIsConfirmUndoOpen(false)
        setConfirmTargetMessageId(null)
        setRevertError(null)
      } else {
        setRevertError(
          tr(
            '无法恢复文件。',
            'Could not restore files.',
            'Dateien konnten nicht wiederhergestellt werden.'
          )
        )
      }
    } catch {
      setRevertError(
        tr(
          '无法恢复文件。',
          'Could not restore files.',
          'Dateien konnten nicht wiederhergestellt werden.'
        )
      )
    } finally {
      setRecoveryLoading(false)
    }
  }, [onUnrevert, tr])

  const handleCloseConfirmUndo = useCallback(() => {
    if (!isReverting) {
      previewSeqRef.current += 1
      setIsConfirmUndoOpen(false)
      setConfirmTargetMessageId(null)
      setRevertPlan(null)
      setLoadingDiff(false)
      setRevertError(null)
      setPreviewFailed(false)
      setRecoveryAvailable(false)
    }
  }, [isReverting])

  const targetMessageTime = useMemo(() => {
    if (!confirmTargetMessageId) return undefined
    const created = messages.find((m) => m.info.id === confirmTargetMessageId)?.info.time?.created
    return created
      ? new Date(created).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : undefined
  }, [confirmTargetMessageId, messages])

  return {
    isConfirmUndoOpen,
    confirmTargetMessageId,
    targetMessageTime,
    revertPlan,
    loadingDiff,
    revertError,
    previewFailed,
    recoveryAvailable,
    recoveryLoading,
    handleInitiateRevert,
    handleExecuteRevert,
    handleRecoverFiles,
    handleCloseConfirmUndo,
  }
}
