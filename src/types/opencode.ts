// OpenCode OpenAPI 3.1 Data Contracts & Schema Types

export interface ProjectIcon {
  color?: string
}

export interface ProjectTime {
  created: number
  updated: number
}

export interface Project {
  id: string
  worktree: string
  name?: string
  vcs?: string
  icon?: ProjectIcon
  time: ProjectTime
  associatedIds?: string[]
}

export interface SessionTokenUsage {
  input: number
  output: number
  reasoning: number
  cache: {
    read: number
    write: number
  }
}

export interface SessionModel {
  id: string
  providerID: string
  variant?: string
}

export interface SessionTime {
  created: number
  updated: number
}

export interface SessionSummary {
  additions: number
  deletions: number
  files: number
}

export interface SessionRevert {
  messageID: string
  partID?: string
  snapshot?: string
  diff?: string
}

export interface RevertSessionOptions {
  partID?: string
  files?: boolean
}

export interface SessionSideQuestionMetadata {
  sideQuestion?: boolean
  parentSessionId?: string
  parentTitle?: string
  anchorMessageId?: string
  anchorMessagePreview?: string
  promotedAt?: number
}

export interface Session {
  id: string
  slug: string
  projectID: string
  directory: string
  parentID?: string
  title: string
  agent: string
  model: SessionModel
  tokens: SessionTokenUsage
  cost: number
  summary?: SessionSummary
  time: SessionTime
  version?: string
  revert?: SessionRevert
  metadata?: SessionSideQuestionMetadata & Record<string, unknown>
  /** Client-only. True while the row is a local stand-in and the daemon list has not caught up. */
  pending?: boolean
}

export interface MessageModel {
  providerID: string
  modelID: string
}

export interface MessageInfo {
  id: string
  sessionID: string
  role: 'user' | 'assistant' | 'system'
  time: {
    created: number
    completed?: number
  }
  summary?: {
    diffs?: unknown[]
  }
  agent?: string
  mode?: string
  modelID?: string
  providerID?: string
  model?: MessageModel
  tokens?: SessionTokenUsage
  cost?: number
  finish?: string
  path?: {
    cwd?: string
    root?: string
  }
  error?: {
    name?: string
    message?: string
    statusCode?: number
    data?: {
      message?: string
      statusCode?: number
      responseBody?: string
      isRetryable?: boolean
      [key: string]: any
    }
    [key: string]: any
  }
}

export interface BasePart {
  id: string
  sessionID: string
  messageID: string
  type: string
}

export interface TextPart extends BasePart {
  type: 'text'
  text: string
}

export interface ReasoningPart extends BasePart {
  type: 'reasoning'
  text: string
  time?: {
    start?: number
    end?: number
  }
}

export interface ToolPartState {
  status: 'pending' | 'running' | 'completed' | 'error'
  input?: Record<string, any>
  output?: string
  error?: string
  title?: string
  metadata?: Record<string, any>
  time?: {
    start?: number
    end?: number
  }
}

export interface ToolPart extends BasePart {
  type: 'tool'
  tool: string
  callID?: string
  state: ToolPartState
}

export interface StepStartPart extends BasePart {
  type: 'step-start'
}

export interface StepFinishPart extends BasePart {
  type: 'step-finish'
  reason?: string
}

export interface FilePart extends BasePart {
  type: 'file'
  mime: string
  filename?: string
  url: string
}

export type MessagePart = TextPart | ReasoningPart | ToolPart | StepStartPart | StepFinishPart | FilePart | BasePart

export interface Message {
  info: MessageInfo
  parts: MessagePart[]
}

export interface TodoItem {
  id?: string
  content?: string
  title?: string
  status?: 'pending' | 'in_progress' | 'completed' | 'cancelled'
  completed?: boolean
}

export interface TodoData {
  todos?: TodoItem[]
  progress?: {
    completed: number
    total: number
  }
}

export interface AgentInfo {
  name: string
  description?: string
  mode?: string
  native?: boolean
  hidden?: boolean
  model?: {
    providerID?: string
    modelID?: string
  }
}

export interface ProviderModelInfo {
  id: string
  name?: string
  displayName?: string
}

export interface ProviderInfo {
  id: string
  name: string
  models: Record<string, ProviderModelInfo>
}

export interface SeniorModelConfig {
  providerID: string
  modelID: string
  name?: string
}

export interface RoutingConfigResponse {
  ok: boolean
  path?: string
  selectedActiveTarget?: string
  seniorModel?: SeniorModelConfig
  activeStandaloneModelIds?: string[]
  subagents?: Record<string, any>
  modelProfiles?: ModelProfilesResponse
  error?: string
}

export interface ModelProfilesResponse {
  ok: boolean
  path?: string
  version?: number
  default_model_id?: string
  aliases?: Record<string, string>
  profiles?: Record<string, any>
  error?: string
}

export type SessionStatusType = 'idle' | 'busy' | 'retry'

export interface SessionStatusPayload {
  type: SessionStatusType
  attempt?: number
  message?: string
  action?: {
    reason: string
    provider: string
    title: string
    message: string
    label: string
    link?: string
  }
  next?: number
}

// SSE Event payload schemas
export interface SSEEventMessagePartDelta {
  sessionID: string
  messageID: string
  partID: string
  field: string
  delta: string
}

export type PartDeltaPayload = SSEEventMessagePartDelta

export interface SSEEventMessagePartUpdated {
  sessionID: string
  part: MessagePart
  time: number
}

export interface SSEEventMessageUpdated {
  sessionID: string
  info: MessageInfo
}

export interface SSEEventSessionStatus {
  sessionID: string
  status: SessionStatusPayload
}

export interface SSEEventSessionError {
  sessionID: string
  error?: any
}

export interface SSEEventSessionIdle {
  sessionID: string
}

export interface SSEPayload {
  id: string
  type: string
  properties: any
}

export interface SSEMessageEvent {
  payload: SSEPayload
}

// Prompt input parts for sendPrompt
export interface TextPartInput {
  type: 'text'
  text: string
}

export interface FilePartInput {
  type: 'file'
  mime: string
  url: string
  filename?: string
}

export type MessagePartInput = TextPartInput | FilePartInput

export interface PromptAttachment {
  id?: string
  name?: string
  mime: string
  url: string
  /** Optional attachment kind: 'image' (default), 'pasted' for numbered pasted text cards (p1, p2...), or 'quote' for quoted chat snippets */
  kind?: 'image' | 'pasted' | 'quote'
  /** Short reference ID such as 'p1', 'p2' */
  pastedId?: string
  /** Full text content when kind === 'pasted' */
  content?: string
}

export interface PermissionRule {
  permission: string
  pattern: string
  action: 'allow' | 'deny' | 'ask'
}

export interface SendPromptOptions {
  agent?: string
  model?: { providerID: string; modelID: string }
  attachments?: PromptAttachment[]
  tools?: Record<string, boolean>
  noReply?: boolean
  system?: string
}

// Daemon configuration
export interface DaemonConfig {
  default_agent?: string
  model?: string
  [key: string]: any
}

// Commands from /command
export interface CommandItem {
  name: string
  description?: string
  [key: string]: any
}

/** A skill package discovered from SKILL.md. Name is never hardcoded in the UI. */
export interface SkillItem {
  name: string
  description?: string
  source?: string
}

// Snapshot diff for message revert preview
export interface SnapshotFileDiff {
  file: string
  patch?: string
  additions: number
  deletions: number
  status?: 'added' | 'deleted' | 'modified'
}

// Interactive question tool protocol (/question, SSE question.asked / question.v2.asked)
export interface QuestionOption {
  label: string
  description?: string
}

export interface QuestionInfo {
  question: string
  header?: string
  options: QuestionOption[]
  multiple?: boolean
  custom?: boolean
}

export interface QuestionToolRef {
  messageID: string
  callID: string
}

export interface QuestionRequest {
  id: string
  sessionID: string
  questions: QuestionInfo[]
  tool?: QuestionToolRef
}

export type SSEEventQuestionAsked = QuestionRequest

export interface SSEEventQuestionReplied {
  sessionID: string
  requestID: string
  answers: string[][]
}

export interface SSEEventQuestionRejected {
  sessionID: string
  requestID: string
}

