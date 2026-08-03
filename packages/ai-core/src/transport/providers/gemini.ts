import type { PipelineOutput, StreamEvent, Message, ToolSpec } from '../../types'
import { Role, StreamEventType, FinishReason } from '../../types'
import type { Transport } from '../transport'
import { getToolCallInput } from './tool-input'

/**
 * Convert internal Message[] into Gemini wire `contents`. Tool results
 * co-located on tool_call parts emit a single follow-up user message
 * containing one functionResponse part per call.
 */
function formatMessages(messages: Message[]): {
  systemInstruction?: unknown
  contents: unknown[]
} {
  let systemInstruction: unknown
  const contents: unknown[] = []

  for (const msg of messages) {
    if (msg.role === Role.System) {
      const text = msg.content
        .filter(p => p.type === 'text')
        .map(p => p.text)
        .join('\n')
      systemInstruction = { parts: [{ text }] }
      continue
    }

    const role = msg.role === Role.Assistant ? 'model' : 'user'
    const parts: unknown[] = []
    const toolResponses: unknown[] = []

    for (const part of msg.content) {
      switch (part.type) {
        case 'text':
          parts.push({ text: part.text })
          break
        case 'image':
          if (part.image.startsWith('http')) {
            parts.push({
              fileData: { fileUri: part.image, mimeType: part.mimeType ?? 'image/png' },
            })
          } else {
            parts.push({
              inlineData: { data: part.image, mimeType: part.mimeType ?? 'image/png' },
            })
          }
          break
        case 'tool_call':
          parts.push({
            functionCall: {
              name: part.toolCall.name,
              args: getToolCallInput(part),
            },
          })
          if (part.result !== undefined) {
            toolResponses.push({
              functionResponse: {
                name: part.toolCall.name,
                response: { result: part.result },
              },
            })
          }
          break
      }
    }

    contents.push({ role, parts })

    if (toolResponses.length > 0) {
      contents.push({ role: 'user', parts: toolResponses })
    }
  }

  return { systemInstruction, contents }
}

function formatWebSearchTool(): unknown {
  return { google_search: {} }
}

function formatTools(tools: ToolSpec[] = [], webSearch?: boolean): unknown[] {
  const formatted: unknown[] = []
  if (tools.length > 0) {
    formatted.push({
      functionDeclarations: tools.map(tool => ({
        name: tool.name,
        description: tool.description,
        parameters: tool.inputSchema,
      })),
    })
  }
  if (webSearch) formatted.push(formatWebSearchTool())
  return formatted
}

export function createGeminiTransport(): Transport {
  return {
    async *stream(request: PipelineOutput): AsyncIterable<StreamEvent> {
      const { messages, tools, provider, options } = request
      const baseUrl = provider.baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta'

      const { systemInstruction, contents } = formatMessages(messages)

      const body: Record<string, unknown> = { contents }
      if (systemInstruction) body.systemInstruction = systemInstruction
      const formattedTools = formatTools(tools, provider.webSearch)
      if (formattedTools.length > 0) body.tools = formattedTools

      const generationConfig: Record<string, unknown> = {}
      if (options?.temperature !== undefined) generationConfig.temperature = options.temperature
      if (options?.maxTokens !== undefined) generationConfig.maxOutputTokens = options.maxTokens
      if (options?.topP !== undefined) generationConfig.topP = options.topP
      if (options?.stop) generationConfig.stopSequences = options.stop
      if (Object.keys(generationConfig).length > 0) body.generationConfig = generationConfig

      const url = `${baseUrl}/models/${provider.model}:streamGenerateContent?key=${provider.apiKey}&alt=sse`

      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...provider.headers,
        },
        body: JSON.stringify(body),
        signal: options?.signal,
      })

      if (!response.ok) {
        const text = await response.text()
        yield {
          type: StreamEventType.Error,
          error: new Error(`Gemini API error ${response.status}: ${text}`),
        }
        return
      }

      if (!response.body) {
        yield { type: StreamEventType.Error, error: new Error('No response body') }
        return
      }

      // Gemini streams JSON chunks separated by newlines when using alt=sse
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      try {
        while (true) {
          if (options?.signal?.aborted) break
          const { done, value } = await reader.read()
          if (done) break

          buffer += decoder.decode(value, { stream: true })

          // SSE format: data: {...}\n\n
          const parts = buffer.split('\n\n')
          buffer = parts.pop()!

          for (const part of parts) {
            const trimmed = part.trim()
            if (!trimmed) continue

            let jsonStr = trimmed
            if (jsonStr.startsWith('data:')) {
              jsonStr = jsonStr.slice(5).trim()
            }
            if (!jsonStr) continue

            let chunk: Record<string, unknown>
            try {
              chunk = JSON.parse(jsonStr)
            } catch {
              continue
            }

            const candidates = chunk.candidates as Array<Record<string, unknown>> | undefined
            if (!candidates || candidates.length === 0) continue

            const candidate = candidates[0]
            const content = candidate.content as Record<string, unknown> | undefined
            const finishReason = candidate.finishReason as string | undefined
            let hasToolCall = false

            if (content) {
              const cParts = content.parts as Array<Record<string, unknown>> | undefined
              if (cParts) {
                for (const p of cParts) {
                  if (typeof p.text === 'string') {
                    yield { type: StreamEventType.TextDelta, text: p.text }
                  }
                  if (p.functionCall) {
                    hasToolCall = true
                    const fc = p.functionCall as Record<string, unknown>
                    const callId = `call_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
                    yield {
                      type: StreamEventType.ToolCallStart,
                      toolCall: { id: callId, name: fc.name as string },
                    }
                    yield {
                      type: StreamEventType.ToolCallDelta,
                      toolCallId: callId,
                      arguments: JSON.stringify(fc.args ?? {}),
                    }
                    yield { type: StreamEventType.ToolCallEnd, toolCallId: callId }
                  }
                }
              }
            }

            if (finishReason) {
              const usageMeta = chunk.usageMetadata as Record<string, number> | undefined
              // Gemini uses STOP even for tool calls, so check if we saw any function calls
              const mappedReason = hasToolCall
                ? FinishReason.ToolCalls
                : finishReason === 'STOP'
                  ? FinishReason.Stop
                  : finishReason === 'MAX_TOKENS'
                    ? FinishReason.Length
                    : finishReason === 'SAFETY'
                      ? FinishReason.ContentFilter
                      : FinishReason.Stop
              yield {
                type: StreamEventType.Finish,
                finishReason: mappedReason,
                usage: usageMeta
                  ? {
                      promptTokens: usageMeta.promptTokenCount ?? 0,
                      completionTokens: usageMeta.candidatesTokenCount ?? 0,
                      totalTokens: usageMeta.totalTokenCount ?? 0,
                    }
                  : undefined,
              }
            }
          }
        }
      } finally {
        reader.releaseLock()
      }
    },
  }
}
