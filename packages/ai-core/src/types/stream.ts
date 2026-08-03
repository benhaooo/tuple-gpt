import type {
  Citation,
  NativeToolAction,
  NativeToolContentPart,
  NativeToolStatus,
  ReasoningContentPart,
  ToolCallContentPart,
} from './message'
import type { ToolError, ToolInteraction, ToolOutput } from './tool'

export const FinishReason = {
  Stop: 'stop',
  ToolCalls: 'tool_calls',
  Length: 'length',
  ContentFilter: 'content_filter',
  Error: 'error',
} as const

export type FinishReason = (typeof FinishReason)[keyof typeof FinishReason]

export interface Usage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
}

export const StreamEventType = {
  TextDelta: 'text_delta',
  ToolCallStart: 'tool_call_start',
  ToolCallDelta: 'tool_call_delta',
  ToolCallEnd: 'tool_call_end',
  ToolCallState: 'tool_call_state',
  NativeToolStart: 'native_tool_start',
  NativeToolDelta: 'native_tool_delta',
  NativeToolEnd: 'native_tool_end',
  TextAnnotations: 'text_annotations',
  ReasoningState: 'reasoning_state',
  ToolResult: 'tool_result',
  ToolInteractionRequired: 'tool_interaction_required',
  Finish: 'finish',
  Error: 'error',
} as const

export type StreamEventType = (typeof StreamEventType)[keyof typeof StreamEventType]

export type StreamEvent =
  | { type: typeof StreamEventType.TextDelta; text: string }
  | { type: typeof StreamEventType.ToolCallStart; toolCall: { id: string; name: string } }
  | { type: typeof StreamEventType.ToolCallDelta; toolCallId: string; arguments: string }
  | { type: typeof StreamEventType.ToolCallEnd; toolCallId: string }
  | {
      type: typeof StreamEventType.ToolCallState
      toolCallId: string
      /** Complete durable invocation state at this transition. */
      state: ToolCallContentPart
    }
  | {
      type: typeof StreamEventType.NativeToolStart
      nativeTool: NativeToolContentPart['nativeTool']
    }
  | {
      type: typeof StreamEventType.NativeToolDelta
      nativeToolId: string
      status?: NativeToolStatus
      action?: NativeToolAction
      sources?: Citation[]
      raw?: unknown
    }
  | {
      type: typeof StreamEventType.NativeToolEnd
      nativeToolId: string
      status: NativeToolStatus
      action?: NativeToolAction
      sources?: Citation[]
      raw?: unknown
    }
  | { type: typeof StreamEventType.TextAnnotations; citations: Citation[] }
  | {
      type: typeof StreamEventType.ReasoningState
      reasoning: ReasoningContentPart['reasoning']
    }
  | {
      type: typeof StreamEventType.ToolResult
      toolCallId: string
      result: string
      output?: ToolOutput
      error?: ToolError
      isError?: boolean
    }
  | {
      type: typeof StreamEventType.ToolInteractionRequired
      toolCallId: string
      toolName: string
      arguments: string
      reason: string
      interactionId: string
      interaction: ToolInteraction
      /** Compatibility mirror of interaction.payload. */
      payload?: unknown
    }
  | { type: typeof StreamEventType.Finish; finishReason: FinishReason; usage?: Usage }
  | { type: typeof StreamEventType.Error; error: Error }
