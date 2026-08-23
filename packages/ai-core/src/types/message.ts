export const Role = {
  System: 'system',
  User: 'user',
  Assistant: 'assistant',
} as const

export type Role = (typeof Role)[keyof typeof Role]

export interface TextContentPart {
  type: 'text'
  text: string
  citations?: Citation[]
}

export interface ImageContentPart {
  type: 'image'
  /** base64 encoded image data or URL */
  image: string
  mimeType?: string
}

import type { JsonObject, ToolError, ToolInteraction, ToolOutput, ToolResolution } from './tool'

export type ToolCallStatus =
  | 'pending'
  | 'running'
  | 'awaiting'
  | 'resolved'
  | 'failed'
  | 'cancelled'

/**
 * A tool call produced by the assistant. The result is co-located here once
 * the tool runs (or a ToolResolution is applied). Wire formats that demand a
 * separate "tool" role message synthesize one in the transport layer.
 */
export interface ToolCallContentPart {
  type: 'tool_call'
  toolCall: {
    id: string
    name: string
    arguments: string
    /** Stable runtime binding identity, filled by the agent loop. */
    bindingId?: string
  }
  /**
   * Lifecycle status of this tool call. Not sent to LLM providers — used by
   * the runtime/UI to track in-flight, awaiting input, completed, cancelled.
   */
  status?: ToolCallStatus
  /** Binding version selected when the call was created. */
  bindingVersion?: number
  /**
   * Strictly validated arguments. Once present, retries/resumes must execute
   * this value instead of reparsing the provider's argument string.
   */
  parsedInput?: JsonObject
  /** Structured output. Undefined while pending/awaiting/failed. */
  output?: ToolOutput
  /** Structured executor/validation error. */
  error?: ToolError
  /** Provider-wire serialization of output/error. */
  result?: string
  /** True when the tool surfaced a failure rather than a value. */
  isError?: boolean
  /** Persistable interaction requested by the executor. */
  interaction?: ToolInteraction
  /** Resolution applied to the latest interaction, when applicable. */
  resolution?: ToolResolution
  /** Number of executor attempts, persisted across interaction resumes. */
  attempt?: number
}

export type NativeToolKind =
  | 'web_search'
  | 'file_search'
  | 'code_interpreter'
  | 'computer_use'
  | 'mcp'
  | 'image_generation'
  | 'unknown'

export type NativeToolStatus = 'pending' | 'in_progress' | 'searching' | 'completed' | 'failed'

export interface NativeToolAction {
  type: string
  query?: string
  queries?: string[]
  url?: string
  pattern?: string
}

export interface Citation {
  type: 'url'
  url: string
  title?: string
  startIndex?: number
  endIndex?: number
  text?: string
  raw?: unknown
}

export interface NativeToolContentPart {
  type: 'native_tool'
  nativeTool: {
    id: string
    provider: string
    kind: NativeToolKind
    status: NativeToolStatus
    name?: string
    action?: NativeToolAction
    sources?: Citation[]
    raw?: unknown
  }
}

export type ReasoningStatus = 'pending' | 'in_progress' | 'completed' | 'failed'

export interface ReasoningContentPart {
  type: 'reasoning'
  reasoning: {
    id: string
    provider: string
    status: ReasoningStatus
    summary?: string
    encryptedContent?: string
    raw?: unknown
  }
}

export type ContentPart =
  | TextContentPart
  | ImageContentPart
  | ToolCallContentPart
  | NativeToolContentPart
  | ReasoningContentPart

export interface Message {
  role: Role
  content: ContentPart[]
}
