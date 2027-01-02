import { Check, MapPin } from 'lucide-react'
import type { AppModalsState } from '../../hooks/useAppModals'
import { api } from '../../services/api'
import type { Message, Project, Session } from '../../types/opencode'
import { resolveActiveMapDirectory } from '../../utils/app-helpers'
import type { BackendMode } from '../../utils/backend-mode'
import type { PendingPermission, PermissionReply } from '../../utils/permission-requests'
import type { ScheduledTask } from '../../utils/scheduler'
import { markSessionRead } from '../../utils/session-unread'
import { PermissionPrompt } from '../chat/PermissionPrompt'
import { SubagentTopologyInspector } from '../chat/SubagentTopologyInspector'
import { CountdownConfirmDialog } from '../common/CountdownConfirmDialog'
import { DiffSidebarDrawer } from '../diff/DiffSidebarDrawer'
import { FloatingMapModal } from '../map/FloatingMapModal'
import { FloatingModelRouter } from '../router/FloatingModelRouter'
import { FloatingSearchModal } from '../search/FloatingSearchModal'
import { FloatingSessionBoardModal } from '../search/FloatingSessionBoardModal'
import { ColorThemeModal } from '../settings/ColorThemeModal'
import { SettingsModal } from '../settings/SettingsModal'
import { BackgroundTasksModal } from '../tasks/BackgroundTasksModal'
import { ScheduledTasksModal } from '../tasks/ScheduledTasksModal'
import { BackendModePicker } from './BackendModePicker'

// Narrow backend-mode state and callbacks required by backend dialogs.
export interface AppModalBackendProps {
  needsInitialPick: boolean
  serverMode: BackendMode
  switching: boolean
  pickingTarget: BackendMode | null
  switchError: string | null
  pickMode: (target: BackendMode) => Promise<void> | void
  switchMode: (target: BackendMode) => Promise<void> | void
  clearSwitchError: () => void
}

// Narrow permission-prompt state and reply handler.
export interface AppModalPermissionsProps {
  pending: readonly PendingPermission[]
  replying: ReadonlySet<string>
  error: string | null
  reply: (requestID: string, reply: PermissionReply) => Promise<void> | void
}

// Read-only session, project, presence, and timeline data needed by global modals.
export interface AppModalSessionContextProps {
  sessions: Session[]
  projects: Project[]
  selectedProjectId: string | null
  activeSessionId: string | null
  activeSession: Session | null
  messages: Message[]
  unreadSessionIds: string[]
  effectiveBusySessionIds: string[]
  searchableSwarmWorkerSessions: Session[]
}

// Explicit action callbacks invoked by top-level modals.
export interface AppModalActionsProps {
  onSelectSession: (sessionId: string) => void
  onSelectSessionAtMessage: (sessionId: string, messageId?: string) => void
  onSelectSwarmWorker: (workerSession: Session) => void
  onNewSession: (directory?: string) => void
  onUpdateSessionTitle: (sessionId: string, newTitle: string) => void
  onRunScheduledTaskNow: (task: ScheduledTask) => Promise<void>
  onAbortSession: () => Promise<void>
  onSendInput: (input: string) => Promise<void>
}

// Domain-grouped props for the global AppModalHost component.
export interface AppModalHostProps {
  isZh: boolean
  modals: AppModalsState
  backend: AppModalBackendProps
  permissions: AppModalPermissionsProps
  sessionContext: AppModalSessionContextProps
  actions: AppModalActionsProps
}

// Hosts all top-level floating modals, permission/backend dialogs, diff drawer, and toast banner.
export function AppModalHost({
  isZh,
  modals,
  backend,
  permissions,
  sessionContext,
  actions,
}: AppModalHostProps) {
  const {
    sessions,
    projects,
    selectedProjectId,
    activeSessionId,
    activeSession,
    messages,
    unreadSessionIds,
    effectiveBusySessionIds,
    searchableSwarmWorkerSessions,
  } = sessionContext

  return (
    <>
      <PermissionPrompt
        pending={permissions.pending}
        replying={permissions.replying}
        error={permissions.error}
        isZh={isZh}
        sessionTitleOf={(sid) => sessions.find((s) => s.id === sid)?.title}
        onReply={(id, answer) => void permissions.reply(id, answer)}
      />

      <BackendModePicker
        isOpen={backend.needsInitialPick}
        serverMode={backend.serverMode}
        switching={backend.switching}
        pickingTarget={backend.pickingTarget}
        error={backend.switchError}
        isZh={isZh}
        onPickMode={(target) => void backend.pickMode(target)}
        onDismissError={backend.clearSwitchError}
      />

      <CountdownConfirmDialog
        isOpen={modals.pendingSwitchMode !== null}
        title={
          isZh
            ? `当前有 ${effectiveBusySessionIds.length} 个任务正在执行`
            : `${effectiveBusySessionIds.length} active task(s) running`
        }
        description={
          isZh
            ? '建议先等当前任务完成再切换模式。若现在就要切，我会先向运行中的会话发送暂停/中止信号，再关闭原后端并切换（两套聊天记录各自保留）。'
            : 'Waiting for running tasks to finish is recommended. Proceeding will first send a pause/abort signal to running sessions, then switch daemons (histories stay separate).'
        }
        confirmText={isZh ? '先暂停任务并立即切换' : 'Pause Tasks & Switch'}
        cancelText={isZh ? '等待任务完成' : 'Wait for Tasks'}
        countdownSeconds={0}
        isDestructive={false}
        onConfirm={() => {
          const target = modals.pendingSwitchMode
          const busyIds = [...effectiveBusySessionIds]
          modals.setPendingSwitchMode(null)
          if (!target) return
          void (async () => {
            await Promise.allSettled(busyIds.map((id) => api.abortSession(id)))
            await new Promise((resolve) => setTimeout(resolve, 250))
            await backend.switchMode(target)
          })()
        }}
        onClose={() => modals.setPendingSwitchMode(null)}
      />

      <SettingsModal
        isOpen={modals.isSettingsOpen}
        onClose={modals.closeSettings}
        initialTab={modals.settingsInitialTab}
      />

      <ColorThemeModal
        isOpen={modals.isColorThemeOpen}
        onClose={() => modals.setIsColorThemeOpen(false)}
      />

      <FloatingMapModal
        isOpen={modals.isMapOpen}
        onClose={modals.closeMap}
        targetSessionId={modals.mapTargetSessionId}
        onSelectSession={actions.onSelectSession}
        projects={projects}
        activeDirectory={resolveActiveMapDirectory(
          projects,
          selectedProjectId,
          activeSession?.directory
        )}
      />

      <FloatingSearchModal
        isOpen={modals.isSearchOpen}
        onClose={() => modals.setIsSearchOpen(false)}
        onSelectSession={actions.onSelectSessionAtMessage}
        sessions={sessions}
        projects={projects}
        initialSelectedProjectId={selectedProjectId}
        unreadSessionIds={unreadSessionIds}
        busySessionIds={effectiveBusySessionIds}
        swarmWorkerSessions={searchableSwarmWorkerSessions}
        onSelectSwarmWorker={actions.onSelectSwarmWorker}
      />

      {modals.isSessionBoardOpen && (
        <FloatingSessionBoardModal
          onClose={() => modals.setIsSessionBoardOpen(false)}
          sessions={sessions}
          projects={projects}
          initialSelectedProjectId={selectedProjectId}
          activeSessionId={activeSessionId}
          unreadSessionIds={unreadSessionIds}
          busySessionIds={effectiveBusySessionIds}
          onSelectSession={(id) => {
            markSessionRead(id)
            actions.onSelectSession(id)
          }}
          onNewSession={actions.onNewSession}
          onUpdateSessionTitle={actions.onUpdateSessionTitle}
        />
      )}

      <ScheduledTasksModal
        isOpen={modals.isScheduledTasksOpen}
        onClose={() => modals.setIsScheduledTasksOpen(false)}
        projects={projects}
        onRunTaskNow={actions.onRunScheduledTaskNow}
      />

      <BackgroundTasksModal
        isOpen={modals.isBackgroundTasksOpen}
        onClose={() => modals.setIsBackgroundTasksOpen(false)}
        activeSessionId={activeSessionId}
        activeSessionTitle={activeSession?.title}
        messages={messages}
        onAbortSession={actions.onAbortSession}
        onSendInput={actions.onSendInput}
      />

      <SubagentTopologyInspector
        isOpen={modals.isSubagentTopologyOpen}
        onClose={() => modals.setIsSubagentTopologyOpen(false)}
        messages={messages}
        activeSession={activeSession}
        childSessions={sessions.filter((s) => s.parentID === activeSessionId)}
      />

      <FloatingModelRouter
        isOpen={modals.isModelRouterOpen}
        initialTab={modals.modelRouterTab}
        onClose={() => modals.setIsModelRouterOpen(false)}
      />

      <DiffSidebarDrawer />

      {modals.toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2 px-3 py-2 bg-[#16181f]/95 border border-[#2d323e] text-zinc-100 text-xs rounded-xl shadow-2xl backdrop-blur-md animate-in fade-in slide-in-from-bottom-2">
          {modals.toastMessage.includes('成功') ? (
            <Check className="w-3.5 h-3.5 text-emerald-400 stroke-[2.5]" />
          ) : (
            <MapPin className="w-3.5 h-3.5 text-sky-400" />
          )}
          <span>{modals.toastMessage}</span>
        </div>
      )}
    </>
  )
}
