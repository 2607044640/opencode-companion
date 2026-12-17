import { useState, useEffect, useRef, useMemo, type ChangeEvent, type KeyboardEvent } from 'react'
import {
  Plus,
  ArrowRight,
  Square,
  Image as ImageIcon,
  Check,
  FileUp,
  Loader2,
  HelpCircle,
  Network,
  PanelRight,
} from 'lucide-react'
import type { Session, Project, TodoItem, Message } from '../../types/opencode'
import type { PromptAttachment } from '../../hooks/useChatStream'
import { api } from '../../services/api'
import { PromptPopover, type PopoverItem } from './PromptPopover'
import { getShortcuts, matchesShortcut, isIMEActive, type ShortcutsMap } from '../../utils/shortcuts'
import { applyAtMentionInsertion } from './prompt-input-helpers'
import { usePreferences } from '../../utils/preferences'
import { isProjectSelected } from '../../utils/app-helpers'
import { useI18n } from '../../utils/i18n'
import { QueuedMessagesList } from './QueuedMessagesList'
import { shouldEnqueueSubmission, type QueuedMessage, type QueuedPromptOptions } from '../../utils/message-queue'
import { applySlashCommand, detectSlashTrigger } from './slash-trigger'
import { rankPopoverItems } from './popover-rank'
import { registerSentMessageAttachments } from '../../utils/copied-user-input'
import { resolvePromptWithConversationMentions } from '../../utils/conversation-mention'
import { SlashCommandGuide } from './SlashCommandGuide'
import {
  parseSlashCommandInput,
  formatSlashCommandPrompt,
} from '../../utils/slash-commands'
import { RevertRecorderNotice } from './RevertRecorderNotice'
import { PromptAttachmentBar } from './PromptAttachmentBar'
import { PromptSelectors } from './PromptSelectors'
import { usePromptAttachments } from './usePromptAttachments'
import { usePromptDraftPersistence } from './usePromptDraftPersistence'
import { usePromptMetadata } from './usePromptMetadata'

export interface DraftInjection {
  text: string
  attachments?: PromptAttachment[]
  timestamp: number
  focus?: boolean
}

export interface PromptDraft {
  text: string
  options?: QueuedPromptOptions
}

interface PromptInputProps {
  activeSessionId?: string | null
  activeSession?: Session | null
  onSend: (
    text: string,
    options?: {
      agent?: string
      model?: { providerID: string; modelID: string }
      attachments?: PromptAttachment[]
    }
  ) => void
  onAbort: () => void
  isBusy: boolean
  /** False until the daemon answers. Neither send nor stop is honest yet. */
  runKnown?: boolean
  queuedMessages?: QueuedMessage[]
  isQueuePaused?: boolean
  onEnqueue?: (draft: PromptDraft) => void
  onSendQueuedNow?: (id: string) => void
  onEditQueued?: (id: string) => void
  onDeleteQueued?: (id: string) => void
  queueEditRequest?: (DraftInjection & { agent?: string; model?: { providerID: string; modelID: string } }) | null
  placeholder?: string
  isZenMode?: boolean
  draftInjection?: DraftInjection | null
  projects?: Project[]
  selectedProjectId?: string | null
  onSelectProject?: (projectId: string | null) => void
  onNewProject?: (name: string, path: string) => Promise<void> | void
  sessions?: Session[]
  todos?: TodoItem[]
  onSideQuestion?: (question: string) => void
  sideQuestionCount?: number
  onToggleSideQuestion?: () => void
  showSwarmButton?: boolean
  isSwarmPanelOpen?: boolean
  isActiveSwarm?: boolean
  swarmActiveCount?: number
  swarmWorkingCount?: number
  onOpenSwarmPanel?: () => void
  onToggleSwarmPanel?: () => void
  showSubagentButton?: boolean
  isSidePanelOpen?: boolean
  onToggleSidePanel?: () => void
  onSelectModel?: (model: { providerID: string; modelID: string; name?: string }) => void
  onSelectAgent?: (agentName: string) => void
  messages?: Message[]
  paneScope?: 'main' | 'side'
  compactSidePanel?: boolean
}

export function PromptInput({
  activeSessionId,
  activeSession,
  messages,
  onSend,
  onAbort,
  isBusy,
  runKnown = true,
  queuedMessages,
  isQueuePaused,
  onEnqueue,
  onSendQueuedNow,
  onEditQueued,
  onDeleteQueued,
  queueEditRequest,
  placeholder = 'Ask anything, @ to mention, / for actions',
  isZenMode,
  draftInjection,
  projects,
  selectedProjectId,
  sessions,
  onSideQuestion,
  sideQuestionCount = 0,
  onToggleSideQuestion,
  showSwarmButton = false,
  isSwarmPanelOpen = false,
  isActiveSwarm = false,
  swarmActiveCount = 0,
  swarmWorkingCount = 0,
  onOpenSwarmPanel,
  onToggleSwarmPanel,
  showSubagentButton = false,
  isSidePanelOpen = false,
  onToggleSidePanel,
  onSelectModel,
  onSelectAgent,
  paneScope = 'main',
  compactSidePanel = false,
}: PromptInputProps) {
  const { prefs } = usePreferences()
  const { lang } = useI18n()
  const isZh = lang?.startsWith('zh') ?? true

  const [text, setText] = useState('')
  const [openSelectorMenu, setOpenSelectorMenu] = useState<'agent' | 'model' | null>(null)
  const [modelSearchQuery, setModelSearchQuery] = useState('')
  const [shortcuts, setShortcuts] = useState<ShortcutsMap>(getShortcuts())

  // Autocomplete Popover State (M6)
  const [popoverOpen, setPopoverOpen] = useState<boolean>(false)
  const [popoverMode, setPopoverMode] = useState<'commands' | 'context' | null>(null)
  const [popoverQuery, setPopoverQuery] = useState<string>('')
  const [popoverSelectedIndex, setPopoverSelectedIndex] = useState<number>(0)
  const [matchingFiles, setMatchingFiles] = useState<string[]>([])

  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const containerBoxRef = useRef<HTMLDivElement>(null)
  const textRef = useRef(text)
  const currentSessionId = activeSessionId || activeSession?.id || '__draft__'
  const currentSessionIdRef = useRef(currentSessionId)

  useEffect(() => {
    textRef.current = text
    currentSessionIdRef.current = currentSessionId
  }, [text, currentSessionId])

  // Chinese IME Shield: composition listeners and state detection
  const isComposingRef = useRef(false)
  const lastCompositionEndTimeRef = useRef(0)

  const handleCompositionStart = () => {
    isComposingRef.current = true
  }

  const handleCompositionEnd = () => {
    isComposingRef.current = false
    lastCompositionEndTimeRef.current = Date.now()
  }

  // Composer metadata: agents, providers, commands, skills & active model reconciliation
  const {
    agents,
    providers,
    commands,
    skills,
    selectedAgent,
    setSelectedAgent,
    selectedAgentRef,
    selectedModel,
    setSelectedModel,
    selectedModelRef,
    activeRoutingModelIds,
    currentModelDisplayName,
    groupedModelsForDropdown,
    loadMeta,
    applyDraftAgentAndModel,
  } = usePromptMetadata({
    activeSessionId,
    activeSession,
    currentSessionIdRef,
    paneScope,
    modelVisibility: prefs.modelVisibility,
    providerVisibility: prefs.providerVisibility,
    modelSearchQuery,
  })

  // Composer attachments: paste, copy-restore, file upload, drag-drop, and quotes
  const {
    attachments,
    attachmentsRef,
    replaceAttachments,
    removeAttachmentByKey,
    updateAttachmentContentByKey,
    inlineAttachmentToText,
    isProcessingImage,
    isDragging,
    fileInputRef,
    handlePaste,
    handleFileSelect,
    handleDragEnter,
    handleDragOver,
    handleDragLeave,
    handleDrop,
  } = usePromptAttachments({
    textRef,
    setText,
    textareaRef,
    messages,
    paneScope,
  })

  // Session draft autosave & persistence (session switch + 5s loop + 1s debounce + unload flush)
  const { isDraftSaved, persistDraftSnapshot, clearCurrentDraft } = usePromptDraftPersistence({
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
    onRestoreDraftMeta: applyDraftAgentAndModel,
  })

  // Handle programmatic draft injection (on revert / restore)
  const lastInjectedTimestamp = useRef<number>(0)
  useEffect(() => {
    if (!draftInjection || draftInjection.timestamp === lastInjectedTimestamp.current) return
    lastInjectedTimestamp.current = draftInjection.timestamp

    const nextText = draftInjection.text || ''
    setText(nextText)
    replaceAttachments(draftInjection.attachments || [])

    if (draftInjection.focus !== false && textareaRef.current) {
      textareaRef.current.focus()
      textareaRef.current.setSelectionRange(nextText.length, nextText.length)
    }
  }, [draftInjection, replaceAttachments])

  // Handle editing a queued message back into the composer
  const lastQueueEditTimestamp = useRef<number>(0)
  useEffect(() => {
    if (!queueEditRequest || queueEditRequest.timestamp === lastQueueEditTimestamp.current) return
    lastQueueEditTimestamp.current = queueEditRequest.timestamp

    const nextText = queueEditRequest.text || ''
    setText(nextText)
    replaceAttachments(queueEditRequest.attachments || [])
    if (queueEditRequest.agent) setSelectedAgent(queueEditRequest.agent)
    if (queueEditRequest.model?.providerID && queueEditRequest.model.modelID) {
      setSelectedModel({
        providerID: queueEditRequest.model.providerID,
        modelID: queueEditRequest.model.modelID,
      })
    }
    if (textareaRef.current) {
      textareaRef.current.focus()
      textareaRef.current.setSelectionRange(nextText.length, nextText.length)
    }
  }, [queueEditRequest, replaceAttachments, setSelectedAgent, setSelectedModel])

  const activeProjectName = useMemo(() => {
    if (activeSession) {
      if (activeSession.projectID && projects) {
        const p = projects.find((proj) => proj.id === activeSession.projectID)
        if (p) return p.name
      }
      if (activeSession.directory) {
        const parts = activeSession.directory.replace(/\\/g, '/').split('/').filter(Boolean)
        if (parts.length > 0) return parts[parts.length - 1]
      }
    }
    if (selectedProjectId && projects) {
      const p = projects.find((proj) => isProjectSelected(proj, selectedProjectId))
      if (p) return p.name
    }
    return 'APISpace'
  }, [activeSession, projects, selectedProjectId])

  useEffect(() => {
    const handleShortcutsUpdate = (e: Event) => {
      const custom = e as CustomEvent<ShortcutsMap>
      setShortcuts(custom.detail || getShortcuts())
    }
    window.addEventListener('shortcuts-updated', handleShortcutsUpdate)
    return () => window.removeEventListener('shortcuts-updated', handleShortcutsUpdate)
  }, [])

  // Close menus and popover on pointerdown outside container
  useEffect(() => {
    const handleClickOutside = (e: PointerEvent) => {
      if (containerBoxRef.current && !containerBoxRef.current.contains(e.target as Node)) {
        setPopoverOpen(false)
        setOpenSelectorMenu(null)
      }
    }
    document.addEventListener('pointerdown', handleClickOutside)
    return () => document.removeEventListener('pointerdown', handleClickOutside)
  }, [])

  // Debounced file search when @ query is active (M6)
  useEffect(() => {
    if (popoverMode === 'context') {
      const timer = setTimeout(async () => {
        try {
          const files = await api.findFiles(popoverQuery || '.', activeSession?.directory)
          setMatchingFiles(files.slice(0, 15))
        } catch (err) {
          console.warn('Failed to query files for autocomplete:', err)
        }
      }, 150)
      return () => clearTimeout(timer)
    } else {
      setMatchingFiles([])
    }
  }, [popoverMode, popoverQuery, activeSession?.directory])

  // Compute matching popover items with title-prioritized ranking
  const popoverItems = useMemo((): PopoverItem[] => {
    if (popoverMode === 'commands') {
      const allCandidates: PopoverItem[] = [
        ...commands.map((c) => ({ type: 'command' as const, item: c })),
        ...skills.map((s) => ({ type: 'skill' as const, item: s })),
      ]
      return rankPopoverItems(allCandidates, popoverQuery)
    }

    if (popoverMode === 'context') {
      const rankedAgents = rankPopoverItems(
        agents.map((a) => ({ type: 'agent' as const, item: a })),
        popoverQuery
      )

      const sessionList = sessions || []
      const rankedSessions = rankPopoverItems(
        sessionList.map((s) => ({ type: 'conversation' as const, item: s })),
        popoverQuery
      )
      const topSessions = rankedSessions.slice(0, 8)

      const fileMatches: PopoverItem[] = matchingFiles.map((f) => ({
        type: 'file',
        item: f,
      }))

      return [...rankedAgents, ...topSessions, ...fileMatches]
    }

    return []
  }, [popoverMode, popoverQuery, commands, skills, agents, sessions, matchingFiles])

  // Derive safe selectedIndex without triggering cascading setState in effect
  const safeSelectedIndex =
    popoverItems.length === 0
      ? 0
      : Math.min(Math.max(0, popoverSelectedIndex), popoverItems.length - 1)

  const activeSlashCommand = useMemo(() => parseSlashCommandInput(text), [text])

  const focusCursorAfterEdit = (cursorPos: number) => {
    setTimeout(() => {
      if (textareaRef.current) {
        textareaRef.current.focus()
        textareaRef.current.selectionStart = textareaRef.current.selectionEnd = cursorPos
      }
    }, 10)
  }

  const handleSelectSlashPreset = (presetValue: string) => {
    if (!activeSlashCommand?.definition) return
    const cmdName = activeSlashCommand.definition.name
    const newText = `/${cmdName} ${presetValue}`
    setText(newText)
    focusCursorAfterEdit(newText.length)
  }

  const handleClearSlashCommand = () => {
    setText('')
    textareaRef.current?.focus()
  }

  // Auto-grow textarea height
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto'
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 180)}px`
    }
  }, [text])

  // Handle popover selection insertion
  const handleSelectPopoverItem = (entry: PopoverItem) => {
    const cursor = textareaRef.current?.selectionStart ?? text.length

    if (entry.type === 'command' || entry.type === 'skill') {
      const applied = applySlashCommand(text, cursor, entry.item.name)
      setPopoverOpen(false)
      setPopoverMode(null)
      if (!applied) return
      setText(applied.text)
      focusCursorAfterEdit(applied.cursor)
      return
    }

    if (entry.type === 'conversation') {
      const inserted = applyAtMentionInsertion(text, cursor, `conversation:${entry.item.id}`)
      if (inserted) {
        setText(inserted.newText)
        setPopoverOpen(false)
        setPopoverMode(null)
        focusCursorAfterEdit(inserted.newCursor)
      }
      return
    }

    if (entry.type === 'agent' || entry.type === 'file') {
      const mentionTarget = entry.type === 'agent' ? entry.item.name : entry.item
      const inserted = applyAtMentionInsertion(text, cursor, mentionTarget)
      if (inserted) {
        setText(inserted.newText)
        if (entry.type === 'agent') {
          setSelectedAgent(entry.item.name)
        }
        setPopoverOpen(false)
        setPopoverMode(null)
        focusCursorAfterEdit(inserted.newCursor)
      }
    }
  }

  // Text change and autocomplete detection
  const handleTextChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value
    setText(val)
    const cursor = e.target.selectionStart ?? val.length

    // Slash menu: start of field, or `/` after whitespace. A `/` inside a word stays text.
    const slash = detectSlashTrigger(val, cursor)
    if (slash) {
      setPopoverMode('commands')
      setPopoverQuery(slash.query.trim().toLowerCase())
      setPopoverSelectedIndex(0)
      setPopoverOpen(true)
      return
    }

    // Check for context mention (@)
    const lastAt = val.lastIndexOf('@', cursor - 1)
    if (lastAt !== -1) {
      const charBefore = lastAt > 0 ? val[lastAt - 1] : ' '
      if (/\s/.test(charBefore)) {
        const query = val.slice(lastAt + 1, cursor)
        if (!query.includes(' ') && !query.includes('\n')) {
          setPopoverMode('context')
          setPopoverQuery(query.toLowerCase())
          setPopoverSelectedIndex(0)
          setPopoverOpen(true)
          return
        }
      }
    }

    setPopoverOpen(false)
    setPopoverMode(null)
  }

  // Keyboard navigation for popover & enter submission
  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Chinese IME Shield: completely bypass shortcut evaluation & submission during IME composition or candidate confirmation cooldown
    if (isIMEActive(e, isComposingRef.current, lastCompositionEndTimeRef.current, 60)) {
      return
    }

    if (popoverOpen && popoverItems.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setPopoverSelectedIndex((prev) => (prev + 1) % popoverItems.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setPopoverSelectedIndex((prev) => (prev - 1 + popoverItems.length) % popoverItems.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        const selected = popoverItems[safeSelectedIndex]
        if (selected) {
          handleSelectPopoverItem(selected)
        }
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setPopoverOpen(false)
        return
      }
    }

    if (matchesShortcut(e, shortcuts.sendMessage)) {
      e.preventDefault()
      handleSend()
      return
    }

    if (matchesShortcut(e, shortcuts.newLine)) {
      // Natural newline insertion in textarea
      return
    }
  }

  const clearComposer = () => {
    clearCurrentDraft()
    setText('')
    replaceAttachments([])
    setPopoverOpen(false)
    setPopoverMode(null)
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto'
    }
  }

  const handleSend = async () => {
    if (isProcessingImage) {
      return
    }

    if (!text.trim() && attachments.length === 0) {
      return
    }

    // Slash Command Directive State Machine
    const slashResult = formatSlashCommandPrompt(text)
    if (slashResult.isSpecialExecution) {
      if (slashResult.specialKind === 'compact') {
        if (activeSessionId) {
          window.dispatchEvent(
            new CustomEvent('opencode:toast', {
              detail: { message: '正在调用官方原版后端压缩会话上下文 (Summarizing session…)' },
            })
          )
          void api.compactSession(activeSessionId, selectedModel).catch((err) => {
            console.error('[PromptInput] Compact session failed:', err)
            window.dispatchEvent(
              new CustomEvent('opencode:toast', {
                detail: { message: '压缩会话失败，请检查模型连接或后端状态' },
              })
            )
          })
        }
        clearComposer()
        return
      }

      if (slashResult.specialKind === 'btw') {
        const question = slashResult.formattedText || text.replace(/^\/btw\s*/, '').trim()
        if (question) {
          if (onSideQuestion) {
            onSideQuestion(question)
          } else {
            onSend(question, { agent: selectedAgent, model: selectedModel, attachments })
          }
          clearComposer()
          return
        }
      }

      if (slashResult.specialKind === 'undo') {
        if (onAbort) {
          onAbort()
        }
        clearComposer()
        return
      }

      if (slashResult.specialKind === 'swarm-board') {
        onOpenSwarmPanel?.()
        clearComposer()
        return
      }
    }

    if (slashResult.specialKind === 'swarm-start') {
      onOpenSwarmPanel?.()
    }

    // Auto-switch suggested agent if command requests it (e.g. /plan -> plan, /goal -> build)
    let agentToSend = selectedAgent
    if (slashResult.suggestedAgent && agents.some((a) => a.name === slashResult.suggestedAgent)) {
      agentToSend = slashResult.suggestedAgent
      setSelectedAgent(slashResult.suggestedAgent)
    }

    let textToSend = slashResult.formattedText || text

    // Resolve @conversation mentions: mount referenced historical conversation context into prompt payload
    if (textToSend.includes('@conversation')) {
      try {
        const { resolvedText } = await resolvePromptWithConversationMentions(
          textToSend,
          sessions || [],
          (sid) => api.getMessages(sid)
        )
        textToSend = resolvedText
      } catch (err) {
        console.warn('[PromptInput] Failed to resolve conversation mentions:', err)
      }
    }

    const draft: PromptDraft = {
      text: textToSend,
      options: {
        agent: agentToSend,
        model: selectedModel,
        attachments,
      },
    }

    if (attachments.length > 0) {
      registerSentMessageAttachments(textToSend, attachments)
    }

    // While the model is working OR when items are already waiting in the queue,
    // Enter / Send appends to the FIFO queue so new messages never cut in line.
    const queueCount = queuedMessages ? queuedMessages.length : 0
    if (shouldEnqueueSubmission(isBusy, queueCount) && onEnqueue) {
      onEnqueue(draft)
      clearComposer()
      return
    }

    if (isBusy) {
      onAbort()
      return
    }

    onSend(draft.text, draft.options)
    clearComposer()
  }

  const handleSelectAgentFromMenu = (agentName: string) => {
    setSelectedAgent(agentName)
    selectedAgentRef.current = agentName
    onSelectAgent?.(agentName)
    if (activeSession?.id) {
      api.switchSessionAgent(activeSession.id, agentName).catch(() => {})
    }
    persistDraftSnapshot({ agent: agentName })
  }

  const handleSelectModelFromMenu = (nextModel: { providerID: string; modelID: string; name?: string }) => {
    setSelectedModel(nextModel)
    selectedModelRef.current = nextModel
    onSelectModel?.(nextModel)
    persistDraftSnapshot({ model: nextModel })
  }

  const isDimmedPrompt = Boolean(isZenMode || prefs.translucentUiChrome || prefs.translucentPromptInput)

  return (
    <div
      data-pane-role={paneScope}
      className={
        isZenMode
          ? 'w-full select-none opacity-25 hover:opacity-100 focus-within:opacity-100 transition-all duration-300 shadow-2xl'
          : `mx-auto w-full ${
              compactSidePanel ? 'px-3 pb-3' : 'px-4 sm:px-6 lg:px-8 pb-4'
            } select-none ${
              isDimmedPrompt
                ? 'opacity-25 hover:opacity-100 focus-within:opacity-100 transition-all duration-300 shadow-2xl '
                : ''
            }${
              compactSidePanel
                ? 'max-w-full'
                : prefs.conversationWidth === 'narrow'
                ? 'max-w-2xl'
                : prefs.conversationWidth === 'wide'
                ? 'max-w-6xl'
                : 'max-w-4xl xl:max-w-5xl'
            }`
      }
    >
      {queuedMessages && queuedMessages.length > 0 && onSendQueuedNow && onEditQueued && onDeleteQueued && (
        <QueuedMessagesList
          items={queuedMessages}
          isPaused={isQueuePaused}
          onSendNow={onSendQueuedNow}
          onEdit={onEditQueued}
          onDelete={onDeleteQueued}
        />
      )}

      <RevertRecorderNotice />

      <div
        ref={containerBoxRef}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`relative rounded-2xl border shadow-2xl transition-all focus-within:border-zinc-700 focus-within:ring-1 focus-within:ring-sky-500/20 ${
          isDragging
            ? 'border-sky-500/80 ring-2 ring-sky-500/30 bg-[#13131a]'
            : isDimmedPrompt
            ? 'bg-[#101016]/95 backdrop-blur-md border-[#2b2b3f] hover:border-zinc-700'
            : 'bg-[#13131a] border-[#262638] hover:border-zinc-700'
        }`}
      >
        {/* Drag and Drop Active Overlay */}
        {isDragging && (
          <div className="absolute inset-0 z-30 flex items-center justify-center rounded-xl bg-[#13131a]/95 backdrop-blur-xs border-2 border-dashed border-sky-500/80 pointer-events-none select-none transition-all">
            <div className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[#1a1e27] border border-sky-500/50 text-sky-300 text-xs font-medium shadow-2xl animate-in zoom-in-95 duration-100">
              <FileUp className="w-4 h-4 text-sky-400 animate-bounce" />
              <span>{isZh ? '释放以注入图片预览缩略图或 @文件引用' : 'Drop to inject images or @file mentions'}</span>
            </div>
          </div>
        )}

        {/* Floating Autocomplete Popover (M6) */}
        <PromptPopover
          isOpen={popoverOpen}
          mode={popoverMode}
          items={popoverItems}
          selectedIndex={safeSelectedIndex}
          onSelect={handleSelectPopoverItem}
          onHoverIndex={setPopoverSelectedIndex}
        />

        {/* Interactive Slash Command Guidance Bar */}
        {activeSlashCommand?.definition && !popoverOpen && (
          <SlashCommandGuide
            definition={activeSlashCommand.definition}
            args={activeSlashCommand.args}
            onSelectPreset={handleSelectSlashPreset}
            onClearCommand={handleClearSlashCommand}
            isZh={isZh}
          />
        )}

        {/* Thumbnail, Pasted Snippet & Quote Preview Bar + Inspection Modals */}
        <PromptAttachmentBar
          attachments={attachments}
          onRemoveAttachment={removeAttachmentByKey}
          onSavePastedContent={updateAttachmentContentByKey}
          onInlinePastedContent={inlineAttachmentToText}
        />

        {/* Hidden File Input for Image Upload */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          onChange={handleFileSelect}
          className="hidden"
        />

        {/* Text Input Area */}
        <textarea
          ref={textareaRef}
          rows={1}
          value={text}
          onChange={handleTextChange}
          onKeyDown={handleKeyDown}
          onCompositionStart={handleCompositionStart}
          onCompositionEnd={handleCompositionEnd}
          onPaste={handlePaste}
          placeholder={isZenMode ? '沉浸阅读中... 输入消息按 Enter 发送' : (placeholder || 'Ask anything, @ to mention, / for actions')}
          className="w-full bg-transparent text-sm text-zinc-100 placeholder-zinc-500 px-4 pt-3.5 pb-2 resize-none focus:outline-none leading-relaxed font-sans max-h-48"
        />

        {/* Bottom Control Bar */}
        <div className="flex items-center justify-between px-3 pb-2.5 pt-1 text-xs">
          {/* Left selectors: Plus, Image Upload, Project, Agent Selector, Model Selector, Pills */}
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="p-1 text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/80 rounded transition-colors"
              title="Attach image or files"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="p-1 text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/80 rounded transition-colors"
              title="Upload image (supports paste from clipboard)"
            >
              <ImageIcon className="w-3.5 h-3.5 text-zinc-400 hover:text-sky-400 transition-colors" />
            </button>

            <span
              className="text-xs font-medium text-zinc-400 hidden sm:inline select-none truncate max-w-[140px]"
              title={activeProjectName}
            >
              {activeProjectName}
            </span>

            <PromptSelectors
              isZenMode={isZenMode}
              openMenu={openSelectorMenu}
              onOpenMenuChange={setOpenSelectorMenu}
              agents={agents}
              selectedAgent={selectedAgent}
              onSelectAgent={handleSelectAgentFromMenu}
              providers={providers}
              activeRoutingModelIds={activeRoutingModelIds}
              selectedModel={selectedModel}
              currentModelDisplayName={currentModelDisplayName}
              modelSearchQuery={modelSearchQuery}
              onModelSearchQueryChange={setModelSearchQuery}
              groupedModelsForDropdown={groupedModelsForDropdown}
              onSelectModel={handleSelectModelFromMenu}
              onRefreshProviders={() => void loadMeta()}
            />

            {/* Side Question Pill Button */}
            {sideQuestionCount > 0 && (
              <button
                type="button"
                onClick={onToggleSideQuestion}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md ${
                  isZenMode ? 'bg-[#101016]' : 'bg-[#13131a]'
                } hover:bg-[#1a1d24] border border-sky-500/30 text-sky-200 text-xs transition-colors cursor-pointer group shadow-sm select-none`}
                title={
                  isZh
                    ? `查看 ${sideQuestionCount} 个侧边提问 (View ${sideQuestionCount} side question${sideQuestionCount > 1 ? 's' : ''})`
                    : `View ${sideQuestionCount} side question${sideQuestionCount > 1 ? 's' : ''}`
                }
              >
                <HelpCircle className="w-3.5 h-3.5 text-sky-400 group-hover:scale-110 transition-transform" />
                <span className="font-medium text-[11px]">
                  {sideQuestionCount} Side Question{sideQuestionCount > 1 ? 's' : ''}
                </span>
              </button>
            )}

            {/* Non-occluded Composer Swarm Pill Button */}
            {!compactSidePanel && showSwarmButton && onToggleSwarmPanel && (
              <button
                type="button"
                onClick={onToggleSwarmPanel}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs transition-colors cursor-pointer group shadow-sm select-none ${
                  isSwarmPanelOpen
                    ? 'bg-violet-950/60 border-violet-500/60 text-violet-100'
                    : isActiveSwarm
                      ? 'bg-violet-950/30 hover:bg-violet-950/50 border-violet-500/35 text-violet-200'
                      : `${isZenMode ? 'bg-[#101016]' : 'bg-[#13131a]'} hover:bg-[#1a1d24] border-zinc-800 text-zinc-300 hover:text-zinc-100`
                }`}
                title={
                  isZh
                    ? '在右侧栏切换 Swarm 蜂群协作面板 (/swarm | Ctrl+Shift+G)'
                    : 'Toggle Swarm tab in Right Side Panel (/swarm | Ctrl+Shift+G)'
                }
              >
                <Network
                  className={`w-3.5 h-3.5 transition-transform group-hover:scale-110 ${
                    swarmWorkingCount > 0 ? 'text-emerald-400 animate-pulse' : 'text-violet-400'
                  }`}
                />
                <span className="font-medium text-[11px]">Swarm</span>
                {isActiveSwarm && (
                  <span className="px-1.5 py-0.2 rounded-full bg-violet-500/20 text-violet-200 text-[10px] font-mono leading-tight">
                    {swarmWorkingCount > 0 ? `${swarmWorkingCount}/${swarmActiveCount}` : swarmActiveCount}
                  </span>
                )}
              </button>
            )}

            {/* Right Side Panel (Subagent / Side Questions) Toggle Pill */}
            {!compactSidePanel && showSubagentButton && onToggleSidePanel && (
              <button
                type="button"
                onClick={onToggleSidePanel}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs transition-colors cursor-pointer group shadow-sm select-none ${
                  isSidePanelOpen && !isSwarmPanelOpen
                    ? 'bg-sky-950/60 border-sky-500/60 text-sky-100'
                    : `${isZenMode ? 'bg-[#101016]' : 'bg-[#13131a]'} hover:bg-[#1a1d24] border-zinc-800 text-zinc-300 hover:text-zinc-100`
                }`}
                title={
                  isZh
                    ? '开关右侧 Subagent / Side Question 面板 (Ctrl+Shift+B)'
                    : 'Toggle Right Subagent / Side Question Panel (Ctrl+Shift+B)'
                }
              >
                <PanelRight className="w-3.5 h-3.5 text-sky-400 transition-transform group-hover:scale-110" />
                <span className="font-medium text-[11px]">Subagent</span>
                {sideQuestionCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-sky-500/20 text-sky-200 text-[10px] font-mono leading-tight">
                    {sideQuestionCount}
                  </span>
                )}
              </button>
            )}
          </div>

          {/* Right Action Button (Send / Stop) */}
          <div className="flex items-center gap-2">
            {isDraftSaved && (text.trim() || attachments.length > 0) && (
              <span
                className="hidden sm:inline-flex items-center gap-1 text-[11px] text-zinc-500 font-mono select-none px-1.5 py-0.5 rounded bg-zinc-900/60 border border-zinc-800/50"
                title={isZh ? '草稿每5秒自动保存至本地，刷新或关闭不会丢失' : 'Draft autosaves every 5s, will not be lost on reload'}
              >
                <Check className="w-2.5 h-2.5 text-emerald-500" />
                <span>{isZh ? '草稿已保存' : 'Draft saved'}</span>
              </span>
            )}
            {!runKnown ? (
              <button
                type="button"
                disabled
                className="w-8 h-8 rounded-full bg-zinc-800 text-zinc-400 flex items-center justify-center cursor-wait"
                title={isZh ? '正在确认状态…' : 'Checking status…'}
                aria-label={isZh ? '正在确认状态' : 'Checking status'}
              >
                <Loader2 className="w-4 h-4 animate-spin" />
              </button>
            ) : isBusy ? (
              <>
                {(text.trim() || attachments.length > 0) && (
                  <button
                    type="button"
                    onClick={handleSend}
                    disabled={isProcessingImage}
                    className="w-8 h-8 rounded-full bg-sky-500 hover:bg-sky-400 text-white flex items-center justify-center transition-all shadow-md shadow-sky-500/20 cursor-pointer active:scale-95"
                    title={isZh ? '加入队列 (Enter)' : 'Queue message (Enter)'}
                  >
                    <ArrowRight className="w-4 h-4 stroke-[2.5]" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={onAbort}
                  className="w-8 h-8 rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center transition-colors shadow cursor-pointer active:scale-95"
                  title="Stop generation"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={handleSend}
                disabled={(!text.trim() && attachments.length === 0) || isProcessingImage}
                className={`w-8 h-8 rounded-full flex items-center justify-center transition-all shadow ${
                  (text.trim() || attachments.length > 0) && !isProcessingImage
                    ? 'bg-sky-500 hover:bg-sky-400 text-white cursor-pointer active:scale-95 shadow-md shadow-sky-500/20'
                    : 'bg-zinc-800 text-zinc-500 cursor-not-allowed'
                }`}
                title={isProcessingImage ? 'Processing image...' : 'Send message (Enter)'}
              >
                {isProcessingImage ? (
                  <Loader2 className="w-4 h-4 animate-spin text-zinc-400" />
                ) : (
                  <ArrowRight className="w-4 h-4 stroke-[2.5]" />
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
