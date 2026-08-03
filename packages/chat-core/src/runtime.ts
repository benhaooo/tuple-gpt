import {
  chat,
  FinishReason,
  normalizeToolRegistry,
  StreamEventType,
  type ToolCallStatus,
  type ToolCallContentPart,
  type ToolCollection,
  type ToolError,
  type ToolInteraction,
  type ToolOutput,
  type ToolResolution,
} from '@tuple-gpt/ai-core'
import { buildRequestMessages, toMessages, toProviderConfig } from './request'
import type { ChatMessage, MessageContent, ModelCapabilities, Provider } from './types'
import { createMessage, type IdTimeOptions } from './conversation'
import {
  appendNativeToolToContent,
  appendReasoningToContent,
  appendTextToContent,
  applyCitationsToLastText,
  cloneContent,
  updateNativeToolInContent,
} from './content'
import { getErrorMessage } from './utils/error'

export type ChatRuntimeEvent =
  | {
      type: 'assistant_started'
      conversationId: string
      turnId: string
      message: ChatMessage
    }
  | {
      type: 'assistant_delta'
      conversationId: string
      turnId: string
      messageId: string
      content: MessageContent[]
    }
  | {
      type: 'assistant_done'
      conversationId: string
      turnId: string
      messageId: string
    }
  | {
      type: 'assistant_error'
      conversationId: string
      turnId: string
      messageId: string
      error: string
    }
  | {
      type: 'tool_call_state'
      conversationId: string
      turnId: string
      toolCallId: string
      state: ToolCallContentPart
    }
  | {
      type: 'tool_call_status'
      conversationId: string
      turnId: string
      toolCallId: string
      status: ToolCallStatus
    }
  | {
      type: 'tool_call_result'
      conversationId: string
      turnId: string
      toolCallId: string
      result: string
      output?: ToolOutput
      error?: ToolError
      isError?: boolean
    }
  | {
      type: 'tool_call_interaction'
      conversationId: string
      turnId: string
      toolCallId: string
      interaction: ToolInteraction
    }
  | {
      type: 'turn_paused'
      conversationId: string
      turnId: string
    }
  | {
      type: 'turn_done'
      conversationId: string
      turnId: string
    }
  | {
      type: 'turn_error'
      conversationId: string
      turnId: string
      error: string
    }
  | {
      type: 'turn_aborted'
      conversationId: string
      turnId: string
    }

export interface StreamAssistantReplyInput extends IdTimeOptions {
  conversationId: string
  turnId: string
  history: ChatMessage[]
  provider: Provider
  model: string
  tools?: ToolCollection
  /**
   * Resolutions for tool calls left suspended at the end of `history`.
   * Forwarded to ai-core's resume phase. Omit on a fresh turn.
   */
  resolutions?: ToolResolution[]
  maxTurns?: number
  systemPrompt?: string
  modelCapabilities?: ModelCapabilities
  signal?: AbortSignal
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

export async function* streamAssistantReply(
  input: StreamAssistantReplyInput,
): AsyncIterable<ChatRuntimeEvent> {
  let assistantMessage: ChatMessage | null = null
  let assistantContent: MessageContent[] = []
  let waitingForInteraction = false
  const toolRegistry = normalizeToolRegistry(input.tools)

  function startAssistantMessage(): ChatRuntimeEvent {
    assistantContent = []
    assistantMessage = createMessage(
      {
        role: 'assistant',
        content: [],
        status: 'streaming',
      },
      input,
    )

    return {
      type: 'assistant_started',
      conversationId: input.conversationId,
      turnId: input.turnId,
      message: assistantMessage,
    }
  }

  function createAssistantDelta(): ChatRuntimeEvent {
    if (!assistantMessage) {
      throw new Error('Assistant message has not started')
    }

    return {
      type: 'assistant_delta',
      conversationId: input.conversationId,
      turnId: input.turnId,
      messageId: assistantMessage.id,
      content: cloneContent(assistantContent),
    }
  }

  function createAssistantDone(): ChatRuntimeEvent | null {
    if (!assistantMessage) return null

    const event: ChatRuntimeEvent = {
      type: 'assistant_done',
      conversationId: input.conversationId,
      turnId: input.turnId,
      messageId: assistantMessage.id,
    }
    assistantMessage = null
    assistantContent = []
    return event
  }

  function createAssistantError(error: string): ChatRuntimeEvent | null {
    if (!assistantMessage) return null

    const event: ChatRuntimeEvent = {
      type: 'assistant_error',
      conversationId: input.conversationId,
      turnId: input.turnId,
      messageId: assistantMessage.id,
      error,
    }
    assistantMessage = null
    assistantContent = []
    return event
  }

  yield startAssistantMessage()

  try {
    const aiMessages = toMessages(buildRequestMessages(input.history))
    const events = chat(aiMessages, {
      provider: toProviderConfig(input.provider, input.model),
      tools: input.tools,
      resolutions: input.resolutions,
      maxTurns: input.maxTurns,
      modelCapabilities: input.modelCapabilities,
      systemPrompt: input.systemPrompt,
      options: {
        maxTokens: 4096,
        signal: input.signal,
      },
    })

    for await (const event of events) {
      if (
        !assistantMessage &&
        event.type !== StreamEventType.ToolCallState &&
        event.type !== StreamEventType.ToolResult &&
        event.type !== StreamEventType.ToolInteractionRequired
      ) {
        yield startAssistantMessage()
      }

      if (event.type === StreamEventType.TextDelta) {
        assistantContent = appendTextToContent(assistantContent, event.text)
        yield createAssistantDelta()
      } else if (event.type === StreamEventType.ToolCallStart) {
        const binding = toolRegistry.getByName(event.toolCall.name)
        assistantContent = [
          ...assistantContent,
          {
            type: 'tool_call',
            toolCall: {
              id: event.toolCall.id,
              name: event.toolCall.name,
              arguments: '',
              ...(binding ? { bindingId: binding.bindingId } : {}),
            },
            status: 'pending',
            ...(binding ? { bindingVersion: binding.version } : {}),
            attempt: 0,
          },
        ]
        yield createAssistantDelta()
      } else if (event.type === StreamEventType.ToolCallDelta) {
        assistantContent = assistantContent.map(part =>
          part.type === 'tool_call' && part.toolCall.id === event.toolCallId
            ? {
                ...part,
                toolCall: {
                  ...part.toolCall,
                  arguments: part.toolCall.arguments + event.arguments,
                },
              }
            : part,
        )
        yield createAssistantDelta()
      } else if (event.type === StreamEventType.NativeToolStart) {
        assistantContent = appendNativeToolToContent(assistantContent, event.nativeTool)
        yield createAssistantDelta()
      } else if (event.type === StreamEventType.NativeToolDelta) {
        assistantContent = updateNativeToolInContent(assistantContent, event.nativeToolId, {
          ...(event.status ? { status: event.status } : {}),
          ...(event.action ? { action: event.action } : {}),
          ...(event.sources ? { sources: event.sources } : {}),
          ...(event.raw ? { raw: event.raw } : {}),
        })
        yield createAssistantDelta()
      } else if (event.type === StreamEventType.NativeToolEnd) {
        assistantContent = updateNativeToolInContent(assistantContent, event.nativeToolId, {
          status: event.status,
          ...(event.action ? { action: event.action } : {}),
          ...(event.sources ? { sources: event.sources } : {}),
          ...(event.raw ? { raw: event.raw } : {}),
        })
        yield createAssistantDelta()
      } else if (event.type === StreamEventType.TextAnnotations) {
        assistantContent = applyCitationsToLastText(assistantContent, event.citations)
        yield createAssistantDelta()
      } else if (event.type === StreamEventType.ReasoningState) {
        assistantContent = appendReasoningToContent(assistantContent, event.reasoning)
        yield createAssistantDelta()
      } else if (event.type === StreamEventType.ToolCallState) {
        yield {
          type: 'tool_call_state',
          conversationId: input.conversationId,
          turnId: input.turnId,
          toolCallId: event.toolCallId,
          state: structuredClone(event.state),
        }
      } else if (event.type === StreamEventType.ToolResult) {
        // ai-core wrote the result onto the tool_call part itself; emit two
        // runtime events so the conversation store updates that same part:
        // status → resolved, plus result/isError fields.
        yield {
          type: 'tool_call_status',
          conversationId: input.conversationId,
          turnId: input.turnId,
          toolCallId: event.toolCallId,
          status: event.isError ? 'failed' : 'resolved',
        }

        yield {
          type: 'tool_call_result',
          conversationId: input.conversationId,
          turnId: input.turnId,
          toolCallId: event.toolCallId,
          result: event.result,
          ...(event.output ? { output: event.output } : {}),
          ...(event.error ? { error: event.error } : {}),
          ...(event.isError ? { isError: true } : {}),
        }
      } else if (event.type === StreamEventType.ToolInteractionRequired) {
        // The assistant message has already been finalized by the preceding
        // Finish event. Just transition the tool_call to 'awaiting' and pause
        // the turn — resolveToolCall will resume it later.
        yield {
          type: 'tool_call_status',
          conversationId: input.conversationId,
          turnId: input.turnId,
          toolCallId: event.toolCallId,
          status: 'awaiting',
        }

        yield {
          type: 'tool_call_interaction',
          conversationId: input.conversationId,
          turnId: input.turnId,
          toolCallId: event.toolCallId,
          interaction: event.interaction,
        }

        waitingForInteraction = true
      } else if (event.type === StreamEventType.Finish) {
        const done = createAssistantDone()
        if (done) yield done
        if (event.finishReason !== FinishReason.ToolCalls) {
          assistantMessage = null
        }
      } else if (event.type === StreamEventType.Error) {
        throw event.error
      }
    }

    yield waitingForInteraction
      ? {
          type: 'turn_paused',
          conversationId: input.conversationId,
          turnId: input.turnId,
        }
      : {
          type: 'turn_done',
          conversationId: input.conversationId,
          turnId: input.turnId,
        }
  } catch (error) {
    if (isAbortError(error)) {
      const done = createAssistantDone()
      if (done) yield done
      yield {
        type: 'turn_aborted',
        conversationId: input.conversationId,
        turnId: input.turnId,
      }
      return
    }

    const message = getErrorMessage(error)
    const assistantError = createAssistantError(message)
    if (assistantError) yield assistantError
    yield {
      type: 'turn_error',
      conversationId: input.conversationId,
      turnId: input.turnId,
      error: message,
    }
  }
}
