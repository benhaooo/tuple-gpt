import type * as z from 'zod'

export type JsonPrimitive = string | number | boolean | null
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[]
export interface JsonObject {
  [key: string]: JsonValue
}

export type ToolEffect = 'read' | 'write' | 'external'

/**
 * Serializable model-facing description of a tool.
 *
 * `inputSchema` is always JSON Schema, never a Zod object: it is what providers
 * receive and what `ToolBindingSnapshot` persists. For Zod-authored tools it is
 * a lazily converted, memoized getter, so reading it is what triggers the
 * conversion.
 */
export interface ToolSpec {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

/** Serializable identity and scheduling metadata captured for a run. */
export interface ToolBindingSnapshot {
  bindingId: string
  providerId: string
  version: number
  effect: ToolEffect
  parallelSafe: boolean
  spec: ToolSpec
}

export interface ToolProvider {
  id: string
  getTools(): readonly ToolBinding[] | Promise<readonly ToolBinding[]>
}

export interface ToolCall {
  id: string
  name: string
  arguments: string
  bindingId?: string
}

export type ToolOutputPart =
  | { type: 'text'; text: string }
  | { type: 'image'; mimeType: string; data: string; uri?: string }

export interface ToolOutput {
  parts: ToolOutputPart[]
}

export interface ToolError {
  code: string
  message: string
  retryable?: boolean
  details?: JsonValue
}

export interface ToolInteraction {
  interactionId: string
  kind: string
  message?: string
  payload?: JsonValue
}

export type ToolTerminalOutcome =
  | { type: 'completed'; output: ToolOutput }
  | { type: 'failed'; error: ToolError }

export type ToolOutcome =
  | ToolTerminalOutcome
  | { type: 'interaction'; interaction: ToolInteraction }

/** An interaction a tool asks for before the agent loop has assigned it an id. */
export type ToolInteractionRequest = Omit<ToolInteraction, 'interactionId'> & {
  interactionId?: string
}

export type ToolExecutionResult =
  | ToolTerminalOutcome
  | { type: 'interaction'; interaction: ToolInteractionRequest }

export type ToolResolution =
  | { toolCallId: string; interactionId: string; type: 'output'; output: ToolOutput }
  | { toolCallId: string; interactionId: string; type: 'deny'; error?: ToolError }
  | { toolCallId: string; interactionId: string; type: 'approve' }

export interface ToolExecutionContext {
  toolCallId: string
  bindingId: string
  signal: AbortSignal
  attempt: number
  resolution?: ToolResolution
  modelCapabilities?: { inputModalities: string[] }
}

export interface ToolExecutor {
  execute(
    binding: ToolBindingSnapshot,
    input: JsonObject,
    context: ToolExecutionContext,
  ): Promise<ToolExecutionResult> | ToolExecutionResult
}

export interface ToolBinding extends ToolBindingSnapshot {
  execute: (
    input: JsonObject,
    context: ToolExecutionContext,
  ) => Promise<ToolExecutionResult> | ToolExecutionResult
  /**
   * The authored Zod schema, when the tool was declared with one.
   *
   * Deliberately absent from `ToolBindingSnapshot`: snapshots are persisted and
   * must stay pure JSON. Two consumers need it:
   * - `ToolRegistry` validates against it directly, so `execute` receives the
   *   value its static type promises rather than a JSON-Schema-shaped
   *   approximation.
   * - Snapshot replay recovers it from the live binding, so a replayed call is
   *   validated the same way the original was.
   */
  zodSchema?: z.ZodType
}

/**
 * Decides whether a call needs the user's approval before it runs. Return the
 * interaction to show, or `undefined` to let the call through. The gate never
 * sees an already-approved call, so it is free to do expensive work (fetch a
 * preview, take a screenshot) to build the payload.
 */
export type ToolApprovalGate = (
  input: JsonObject,
  context: ToolExecutionContext,
) => Promise<ToolInteractionRequest | undefined> | ToolInteractionRequest | undefined

export type ToolInputValidationResult =
  | { success: true; value: JsonObject }
  | { success: false; error: string }

export interface CompiledToolInputValidator {
  validate(input: unknown): ToolInputValidationResult
}

export interface RegisteredToolBinding extends ToolBinding {
  readonly inputValidator: CompiledToolInputValidator
}
