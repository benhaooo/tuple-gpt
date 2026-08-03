import {
  ProviderType,
  type ContentPart,
  type ToolBindingSnapshot,
  type ToolResolution,
} from '@tuple-gpt/ai-core'

export type TurnStatus =
  | 'running'
  | 'waiting_for_interaction'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'interrupted'

export type MessageRole = 'user' | 'assistant'

export type MessageStatus = 'streaming' | 'done' | 'error'

export type MessageContent = ContentPart

export type AttachmentCategory = 'text' | 'image' | 'pdf'

export type JsonPrimitive = string | number | boolean | null
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue }

/**
 * A lightweight host-owned resource hint captured when a turn is created.
 * Resources identify live objects (for example a browser tab); they never
 * embed the object's full content. Agents use tools to inspect the resource.
 */
export interface AgentResource {
  id: string
  kind: string
  title: string
  uri?: string
  metadata: Record<string, JsonValue>
  capturedAt: string
}

export interface ModelCapabilities {
  inputModalities: Array<'text' | 'image' | 'pdf'>
}

export interface AgentRunConfig {
  providerId: string
  model: string
  modelCapabilities: ModelCapabilities
  maxSteps: number
  tools: ToolBindingSnapshot[]
  resources: AgentResource[]
  promptVersion: string
}

export interface PersistedInteractionResolution {
  interactionId: string
  toolCallId: string
  resolution: ToolResolution
  submittedAt: string
}

export interface MessageAttachment {
  id: number | string
  type: string
  title: string
  url?: string
  icon?: string
  category?: AttachmentCategory
  textContent?: string
  mimeType?: string
  base64Data?: string
  fileSize?: number
}

export interface ChatMessage {
  id: string
  role: MessageRole
  content: MessageContent[]
  status: MessageStatus
  createdAt: string
  updatedAt: string
  error?: string
  attachments?: MessageAttachment[]
  resources?: AgentResource[]
}

export interface ChatTurn {
  id: string
  status: TurnStatus
  providerId: string
  model: string
  runConfig: AgentRunConfig
  interactionResolutions: PersistedInteractionResolution[]
  messages: ChatMessage[]
  startedAt: string
  endedAt?: string
  error?: string
}

export interface Conversation {
  id: string
  title: string
  turns: ChatTurn[]
  createdAt: string
  updatedAt: string
}

export interface Provider {
  id: string
  name: string
  baseUrl: string
  apiKey: string
  format: ProviderType
  useAgentApi?: boolean
  /** Available model IDs for this provider */
  models: string[]
  /** Links to a preset provider (undefined for custom providers) */
  presetId?: string
  createdAt: string
  updatedAt: string
}

export interface ProviderPreset {
  id: string
  name: string
  format: ProviderType
  defaultBaseUrl: string
  defaultModels: string[]
}

/** A resolved model selection: which provider + which model */
export interface ModelSelection {
  providerId: string
  model: string
}

/** Alias for backward compatibility with older extension utilities. */
export type Assistant = Provider

export interface ErrorBlock {
  type: 'network' | 'timeout' | 'auth' | 'quota' | 'validation' | 'api' | 'unknown'
  message: string
  details: string
  timestamp: string
  provider: string
  model?: string
  code?: number
  originalError?: any
}
