import type {
  Citation,
  ContentPart,
  JsonObject,
  Message,
  NativeToolContentPart,
  PipelineOutput,
  ProviderConfig,
  ReasoningContentPart,
  RequestOptions,
  RegisteredToolBinding,
  StreamEvent,
  ToolCall,
  ToolCallContentPart,
  ToolError,
  ToolOutcome,
  ToolResolution,
  ToolSpec,
  ToolTerminalOutcome,
} from '../types'
import { FinishReason, Role, StreamEventType } from '../types'
import type { ToolCollection } from '../tools'
import { normalizeToolRegistry, serializeToolOutcome, toToolSpec } from '../tools'
import type { PipelineStep } from '../pipeline/pipeline'
import { createPipeline } from '../pipeline/pipeline'
import type { Transport } from '../transport/transport'

export interface AgentLoopOptions {
  messages: Message[]
  transport: Transport
  tools?: ToolCollection
  resolutions?: ToolResolution[]
  pipeline?: PipelineStep[]
  provider: ProviderConfig
  options?: RequestOptions
  maxTurns?: number
  modelCapabilities?: { inputModalities: string[] }
}

interface Invocation {
  part: ToolCallContentPart
  call: ToolCall
  binding?: RegisteredToolBinding
  resolution?: ToolResolution
}

export async function* runAgentLoop(opts: AgentLoopOptions): AsyncGenerator<StreamEvent> {
  const {
    messages,
    transport,
    tools,
    resolutions,
    pipeline: pipelineSteps = [],
    provider,
    options,
    maxTurns = 10,
    modelCapabilities,
  } = opts

  const pipeline = createPipeline(...pipelineSteps)
  const registry = normalizeToolRegistry(tools)
  const toolSpecs: ToolSpec[] | undefined = tools ? registry.list().map(toToolSpec) : undefined
  const signal = options?.signal ?? new AbortController().signal

  if (resolutions?.length) {
    const byId = new Map(resolutions.map(resolution => [resolution.toolCallId, resolution]))
    const pending = collectPendingToolCalls(messages)
    const approved: Invocation[] = []

    for (const part of pending) {
      const resolution = byId.get(part.toolCall.id)
      if (!resolution) continue
      if (part.interaction?.interactionId !== resolution.interactionId) continue
      part.resolution = structuredClone(resolution)

      if (resolution.type === 'output') {
        const outcome: ToolTerminalOutcome = { type: 'completed', output: resolution.output }
        applyTerminalOutcome(part, outcome)
        yield toStateEvent(part)
        yield toResultEvent(part.toolCall.id, outcome)
        continue
      }

      if (resolution.type === 'deny') {
        const outcome: ToolTerminalOutcome = {
          type: 'failed',
          error: resolution.error ?? {
            code: 'TOOL_DENIED',
            message: 'The tool interaction was denied',
            retryable: false,
          },
        }
        applyTerminalOutcome(part, outcome)
        yield toStateEvent(part)
        yield toResultEvent(part.toolCall.id, outcome)
        continue
      }

      approved.push(
        resolveInvocation(part, registry.getByBindingId(part.toolCall.bindingId ?? ''), resolution),
      )
    }

    if (approved.length > 0) {
      for await (const event of dispatchInvocations(approved, signal, modelCapabilities))
        yield event
    }
    if (findBlockingToolCallParts(messages).length > 0) return

    const deferred = collectPendingToolCalls(messages)
      .filter(part => part.status === 'pending')
      .map(part => resolveInvocation(part, registry.getByBindingId(part.toolCall.bindingId ?? '')))
    if (deferred.length > 0) {
      for await (const event of dispatchInvocations(deferred, signal, modelCapabilities))
        yield event
      if (findBlockingToolCallParts(messages).length > 0 || hasDeferredToolCalls(deferred)) return
    }
  }

  for (let turn = 0; turn < maxTurns; turn++) {
    const prepared: PipelineOutput = pipeline({
      messages,
      tools: toolSpecs,
      provider,
      options,
    })

    const assistantContent: ContentPart[] = []
    const pendingToolCalls: ToolCall[] = []
    const toolCallArgs = new Map<string, string>()
    const toolCallParts = new Map<string, ToolCallContentPart>()
    const nativeToolParts = new Map<string, NativeToolContentPart>()
    let finishReason: string | undefined

    for await (const event of transport.stream(prepared)) {
      yield event

      switch (event.type) {
        case StreamEventType.TextDelta:
          appendTextPart(assistantContent, event.text)
          break
        case StreamEventType.ToolCallStart: {
          const binding = registry.getByName(event.toolCall.name)
          const call: ToolCall = {
            id: event.toolCall.id,
            name: event.toolCall.name,
            arguments: '',
            ...(binding ? { bindingId: binding.bindingId } : {}),
          }
          pendingToolCalls.push(call)
          toolCallArgs.set(call.id, '')
          const part: ToolCallContentPart = {
            type: 'tool_call',
            toolCall: { ...call },
            status: 'pending',
            ...(binding ? { bindingVersion: binding.version } : {}),
            attempt: 0,
          }
          toolCallParts.set(call.id, part)
          assistantContent.push(part)
          break
        }
        case StreamEventType.ToolCallDelta: {
          const argumentsText = (toolCallArgs.get(event.toolCallId) ?? '') + event.arguments
          toolCallArgs.set(event.toolCallId, argumentsText)
          const part = toolCallParts.get(event.toolCallId)
          if (part) part.toolCall.arguments = argumentsText
          break
        }
        case StreamEventType.ToolCallEnd: {
          const argumentsText = toolCallArgs.get(event.toolCallId) ?? ''
          const call = pendingToolCalls.find(candidate => candidate.id === event.toolCallId)
          if (call) call.arguments = argumentsText
          const part = toolCallParts.get(event.toolCallId)
          if (part) part.toolCall.arguments = argumentsText
          break
        }
        case StreamEventType.NativeToolStart: {
          const part: NativeToolContentPart = {
            type: 'native_tool',
            nativeTool: { ...event.nativeTool },
          }
          nativeToolParts.set(event.nativeTool.id, part)
          assistantContent.push(part)
          break
        }
        case StreamEventType.NativeToolDelta: {
          const part = nativeToolParts.get(event.nativeToolId)
          if (part) {
            part.nativeTool = {
              ...part.nativeTool,
              ...(event.status ? { status: event.status } : {}),
              ...(event.action ? { action: event.action } : {}),
              ...(event.sources ? { sources: event.sources } : {}),
              ...(event.raw ? { raw: event.raw } : {}),
            }
          }
          break
        }
        case StreamEventType.NativeToolEnd: {
          const part = nativeToolParts.get(event.nativeToolId)
          if (part) {
            part.nativeTool = {
              ...part.nativeTool,
              status: event.status,
              ...(event.action ? { action: event.action } : {}),
              ...(event.sources ? { sources: event.sources } : {}),
              ...(event.raw ? { raw: event.raw } : {}),
            }
          }
          break
        }
        case StreamEventType.TextAnnotations:
          applyCitationsToLastText(assistantContent, event.citations)
          break
        case StreamEventType.ReasoningState:
          upsertReasoningPart(assistantContent, event.reasoning)
          break
        case StreamEventType.Finish:
          finishReason = event.finishReason
          break
        case StreamEventType.Error:
          return
      }
    }

    if (assistantContent.length > 0) {
      messages.push({ role: Role.Assistant, content: assistantContent })
    }

    if (finishReason !== FinishReason.ToolCalls || pendingToolCalls.length === 0 || !tools) break

    const invocations = pendingToolCalls.flatMap(call => {
      const part = toolCallParts.get(call.id)
      return part ? [resolveInvocation(part, registry.getByBindingId(call.bindingId ?? ''))] : []
    })
    for await (const event of dispatchInvocations(invocations, signal, modelCapabilities))
      yield event
    if (findBlockingToolCallParts(messages).length > 0 || hasDeferredToolCalls(invocations)) return
  }
}

/**
 * Read calls form one concurrent group. Write calls are barriers and execute
 * serially. Once any completed group requests interaction, no later call is
 * invoked; reads already started in that concurrent group still finish.
 */
async function* dispatchInvocations(
  invocations: Invocation[],
  signal: AbortSignal,
  modelCapabilities?: { inputModalities: string[] },
): AsyncGenerator<StreamEvent> {
  let index = 0
  while (index < invocations.length) {
    const first = invocations[index]
    const batch: Invocation[] = [first]
    index += 1

    if (first.binding?.effect === 'read' && first.binding.parallelSafe) {
      while (index < invocations.length) {
        const candidate = invocations[index]
        if (candidate.binding?.effect !== 'read' || !candidate.binding.parallelSafe) break
        batch.push(candidate)
        index += 1
      }
    }

    const executable: Invocation[] = []
    for (const invocation of batch) {
      const preparationError = prepareInvocation(invocation)
      if (preparationError) {
        applyTerminalOutcome(invocation.part, preparationError)
        yield toStateEvent(invocation.part)
        yield toResultEvent(invocation.call.id, preparationError)
      } else {
        beginInvocation(invocation)
        executable.push(invocation)
        // This event is yielded before execute starts, so a durable consumer
        // can persist the parsed input and running attempt first.
        yield toStateEvent(invocation.part)
      }
    }

    const results = await Promise.all(
      executable.map(async invocation => ({
        invocation,
        outcome: await executePreparedInvocation(invocation, signal, modelCapabilities),
      })),
    )

    let awaiting = false
    for (const { invocation, outcome } of results) {
      if (outcome.type === 'interaction') {
        applyInteraction(invocation.part, outcome)
        yield toStateEvent(invocation.part)
        yield toInteractionEvent(invocation.call, invocation.part, outcome)
        awaiting = true
      } else {
        applyTerminalOutcome(invocation.part, outcome)
        yield toStateEvent(invocation.part)
        yield toResultEvent(invocation.call.id, outcome)
      }
    }

    if (awaiting) return
  }
}

function resolveInvocation(
  part: ToolCallContentPart,
  binding?: RegisteredToolBinding,
  resolution?: ToolResolution,
): Invocation {
  return {
    part,
    binding,
    resolution,
    call: {
      id: part.toolCall.id,
      name: part.toolCall.name,
      arguments: part.toolCall.arguments,
      bindingId: part.toolCall.bindingId,
    },
  }
}

function prepareInvocation(invocation: Invocation): ToolTerminalOutcome | undefined {
  const { binding, call, part } = invocation
  if (!binding) {
    return failed('TOOL_UNAVAILABLE', `Tool "${call.name}" is not registered`, false)
  }

  if (part.bindingVersion !== undefined && part.bindingVersion !== binding.version) {
    return failed(
      'TOOL_BINDING_VERSION_MISMATCH',
      `Tool "${call.name}" expected binding version ${part.bindingVersion}, received ${binding.version}`,
      false,
    )
  }
  part.bindingVersion = binding.version

  // parsedInput is the durable validation boundary. A resumed invocation must
  // never reinterpret a provider argument string that may have changed.
  if (part.parsedInput !== undefined) return undefined

  const parsed = parseToolArguments(call.arguments)
  if (!parsed.ok) return { type: 'failed', error: parsed.error }

  const validation = binding.inputValidator.validate(parsed.value)
  if (!validation.success) {
    // Retryable: the message names the offending field and its legal values, so
    // the model can correct the arguments on the next turn.
    return failed('INVALID_TOOL_ARGUMENTS', validation.error, true)
  }
  part.parsedInput = structuredClone(validation.value)
  return undefined
}

function beginInvocation(invocation: Invocation): void {
  const { part, resolution } = invocation
  part.status = 'running'
  part.attempt = (part.attempt ?? 0) + 1
  part.interaction = undefined
  part.output = undefined
  part.error = undefined
  part.result = undefined
  part.isError = undefined
  if (resolution) part.resolution = structuredClone(resolution)
}

async function executePreparedInvocation(
  invocation: Invocation,
  signal: AbortSignal,
  modelCapabilities?: { inputModalities: string[] },
): Promise<ToolOutcome> {
  const { binding, call, part } = invocation
  if (!binding || part.parsedInput === undefined) {
    return failed('TOOL_NOT_PREPARED', `Tool "${call.name}" was not prepared`, false)
  }
  try {
    const result = await binding.execute(part.parsedInput, {
      toolCallId: call.id,
      bindingId: binding.bindingId,
      signal,
      attempt: part.attempt ?? 1,
      resolution: invocation.resolution,
      modelCapabilities,
    })
    if (result.type !== 'interaction') return result
    return {
      type: 'interaction',
      interaction: {
        ...result.interaction,
        interactionId:
          result.interaction.interactionId || createInteractionId(call.id, part.attempt ?? 1),
      },
    }
  } catch (error) {
    return failed(
      signal.aborted ? 'TOOL_ABORTED' : 'TOOL_EXECUTION_FAILED',
      error instanceof Error ? error.message : String(error),
      !signal.aborted,
    )
  }
}

function parseToolArguments(
  value: string,
): { ok: true; value: JsonObject } | { ok: false; error: ToolError } {
  let parsed: unknown
  try {
    parsed = JSON.parse(value || '{}')
  } catch (error) {
    return {
      ok: false,
      error: {
        code: 'INVALID_TOOL_ARGUMENTS',
        message: `Tool arguments are not valid JSON: ${
          error instanceof Error ? error.message : String(error)
        }`,
        retryable: true,
      },
    }
  }
  if (!isJsonObject(parsed)) {
    return {
      ok: false,
      error: {
        code: 'INVALID_TOOL_ARGUMENTS',
        message: 'Tool arguments must be a JSON object',
        retryable: true,
      },
    }
  }
  return { ok: true, value: parsed }
}

function failed(code: string, message: string, retryable: boolean): ToolTerminalOutcome {
  return { type: 'failed', error: { code, message, retryable } }
}

function applyTerminalOutcome(part: ToolCallContentPart, outcome: ToolTerminalOutcome): void {
  part.result = serializeToolOutcome(outcome)
  part.interaction = undefined
  if (outcome.type === 'completed') {
    part.output = outcome.output
    part.error = undefined
    part.status = 'resolved'
    part.isError = undefined
  } else {
    part.output = undefined
    part.error = outcome.error
    part.status = 'failed'
    part.isError = true
  }
}

function applyInteraction(
  part: ToolCallContentPart,
  outcome: Extract<ToolOutcome, { type: 'interaction' }>,
): void {
  ensureInteractionId(part.toolCall.id, part.attempt ?? 1, outcome.interaction)
  part.status = 'awaiting'
  part.interaction = outcome.interaction
  part.result = undefined
  part.output = undefined
  part.error = undefined
  part.isError = undefined
}

function toStateEvent(part: ToolCallContentPart): StreamEvent {
  return {
    type: StreamEventType.ToolCallState,
    toolCallId: part.toolCall.id,
    state: structuredClone(part),
  }
}

function toResultEvent(toolCallId: string, outcome: ToolTerminalOutcome): StreamEvent {
  if (outcome.type === 'completed') {
    return {
      type: StreamEventType.ToolResult,
      toolCallId,
      result: serializeToolOutcome(outcome),
      output: outcome.output,
    }
  }
  return {
    type: StreamEventType.ToolResult,
    toolCallId,
    result: serializeToolOutcome(outcome),
    error: outcome.error,
    isError: true,
  }
}

function toInteractionEvent(
  call: ToolCall,
  part: ToolCallContentPart,
  outcome: Extract<ToolOutcome, { type: 'interaction' }>,
): StreamEvent {
  const interactionId = ensureInteractionId(call.id, part.attempt ?? 1, outcome.interaction)
  return {
    type: StreamEventType.ToolInteractionRequired,
    toolCallId: call.id,
    toolName: call.name,
    arguments: call.arguments,
    reason: outcome.interaction.kind,
    interactionId,
    interaction: outcome.interaction,
    ...(outcome.interaction.payload !== undefined ? { payload: outcome.interaction.payload } : {}),
  }
}

function ensureInteractionId(
  toolCallId: string,
  attempt: number,
  interaction: { interactionId: string },
): string {
  if (!interaction.interactionId) {
    interaction.interactionId = createInteractionId(toolCallId, attempt)
  }
  return interaction.interactionId
}

function createInteractionId(toolCallId: string, attempt: number): string {
  return `${toolCallId}:interaction:${attempt}:${globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)}`
}

function appendTextPart(content: ContentPart[], text: string): void {
  if (!text) return
  const last = content[content.length - 1]
  if (last?.type === 'text') last.text += text
  else content.push({ type: 'text', text })
}

function applyCitationsToLastText(content: ContentPart[], citations: Citation[]): void {
  if (citations.length === 0) return
  const lastText = [...content].reverse().find(part => part.type === 'text')
  if (lastText?.type === 'text') {
    lastText.citations = [...(lastText.citations ?? []), ...citations]
  }
}

function upsertReasoningPart(
  content: ContentPart[],
  reasoning: ReasoningContentPart['reasoning'],
): void {
  const index = content.findIndex(
    part => part.type === 'reasoning' && part.reasoning.id === reasoning.id,
  )
  const existing = index === -1 ? undefined : content[index]
  const part: ReasoningContentPart = {
    type: 'reasoning',
    reasoning:
      existing?.type === 'reasoning'
        ? {
            ...existing.reasoning,
            ...reasoning,
            ...(reasoning.summary !== undefined ? { summary: reasoning.summary } : {}),
            ...(reasoning.encryptedContent !== undefined
              ? { encryptedContent: reasoning.encryptedContent }
              : {}),
            ...(reasoning.raw !== undefined ? { raw: reasoning.raw } : {}),
          }
        : { ...reasoning },
  }
  if (index === -1) content.push(part)
  else content[index] = part
}

function findBlockingToolCallParts(messages: Message[]): ToolCallContentPart[] {
  return collectPendingToolCalls(messages).filter(part => part.status === 'awaiting')
}

function hasDeferredToolCalls(invocations: Invocation[]): boolean {
  return invocations.some(
    invocation => invocation.part.status === 'pending' || invocation.part.status === 'running',
  )
}

export function collectPendingToolCalls(messages: readonly Message[]): ToolCallContentPart[] {
  return messages.flatMap(message =>
    message.role === Role.Assistant
      ? message.content.filter(
          (part): part is ToolCallContentPart =>
            part.type === 'tool_call' && part.result === undefined,
        )
      : [],
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function isJsonObject(value: unknown): value is JsonObject {
  if (!isRecord(value)) return false
  return Object.values(value).every(isJsonValue)
}

function isJsonValue(value: unknown): boolean {
  if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return true
  if (Array.isArray(value)) return value.every(isJsonValue)
  return isJsonObject(value)
}
