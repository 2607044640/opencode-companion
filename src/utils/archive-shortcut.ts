import { matchesShortcut, type ShortcutItem } from './shortcuts'
import { toggleArchiveSessionId } from './archiving'

export interface ArchiveShortcutInput {
  readonly event: Pick<
    KeyboardEvent,
    'key' | 'code' | 'keyCode' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'repeat' | 'isComposing'
  >
  readonly shortcut?: ShortcutItem | null
  readonly activeSessionId: string | null
  readonly draftSessionId?: string
  readonly isInConversationView: boolean
  readonly storage?: Storage
  readonly onArchivedCloseTab?: (sessionId: string) => void
}

export interface ArchiveShortcutResult {
  readonly handled: boolean
  readonly archived?: boolean
  readonly sessionId?: string
}

export function handleConversationArchiveShortcut({
  event,
  shortcut,
  activeSessionId,
  draftSessionId = '__draft__',
  isInConversationView,
  storage,
  onArchivedCloseTab,
}: ArchiveShortcutInput): ArchiveShortcutResult {
  if (!isInConversationView) return { handled: false }
  if (!shortcut || !matchesShortcut(event as KeyboardEvent, shortcut)) {
    return { handled: false }
  }
  if (!activeSessionId || activeSessionId === draftSessionId) {
    return { handled: false }
  }
  if (event.repeat) {
    // Consume key-repeat so holding Ctrl+Shift+A never bounces archive/unarchive.
    return { handled: true }
  }

  const res = toggleArchiveSessionId(activeSessionId, storage)
  if (res.archived && onArchivedCloseTab) {
    onArchivedCloseTab(activeSessionId)
  }
  return {
    handled: true,
    archived: res.archived,
    sessionId: activeSessionId,
  }
}
