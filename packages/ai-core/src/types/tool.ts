import { defaultToolSchemaCompiler } from '../schema/z-schema'

export type JsonPrimitive = string | number | boolean | null
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[]
export interface JsonObject {
  [key: string]: JsonValue
}

export type ToolEffect = 'read' | 'write' | 'external'

/** Serializable model-facing description of a tool. */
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

/** 将字符串或 JSON 对象包装为 text part。 */
export function textBlock(value: string | JsonValue): ToolOutputPart {
  return { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }
}

/**
 * 将二进制图片包装为 image part。`data` 是 Base64，直接随工具结果发给模型；
 * `uri` 是可选的持久化引用（如 `artifact://<id>`），仅用于序列化占位和后续回查，
 * 不参与本次推理。
 */
export function imageBlock(data: string, mimeType: string, uri?: string): ToolOutputPart {
  return { type: 'image', mimeType, data, ...(uri ? { uri } : {}) }
}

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
}

export type ToolInputValidationResult =
  | { success: true; value: JsonObject }
  | { success: false; error: string }

export interface CompiledToolInputValidator {
  validate(input: unknown): ToolInputValidationResult
}

export interface ToolSchemaCompileContext {
  bindingId: string
  toolName: string
  version: number
}

export interface ToolSchemaCompiler {
  compile(
    schema: Record<string, unknown>,
    context: ToolSchemaCompileContext,
  ): CompiledToolInputValidator
}

export interface RegisteredToolBinding extends ToolBinding {
  readonly inputValidator: CompiledToolInputValidator
}

export interface ToolRegistryOptions {
  schemaCompiler?: ToolSchemaCompiler
}

export class ToolSchemaError extends Error {
  readonly code = 'INVALID_TOOL_SCHEMA'
  readonly bindingId: string
  readonly toolName: string
  readonly originalError: unknown

  constructor(binding: ToolBinding, error: unknown) {
    super(
      `Tool "${binding.spec.name}" has an invalid input schema: ${error instanceof Error ? error.message : String(error)}`,
    )
    this.name = 'ToolSchemaError'
    this.bindingId = binding.bindingId
    this.toolName = binding.spec.name
    this.originalError = error
  }
}

export type ToolCollection = readonly ToolBinding[] | ToolRegistry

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

export interface DefineToolInput {
  bindingId?: string
  providerId?: string
  version?: number
  effect?: ToolEffect
  parallelSafe?: boolean
  name: string
  description: string
  inputSchema: Record<string, unknown>
  execute: ToolBinding['execute']
  /**
   * Optional approval gate. `defineTool` wraps `execute` with it so a tool only
   * has to state its risk policy — the agent loop's pause/resume protocol and
   * the re-entry check are handled here.
   */
  approval?: ToolApprovalGate
}

/**
 * Wraps `execute` with the approval handshake so every tool gets the re-entry
 * check for free. The gate runs only while the call is unapproved: once the user
 * approves, the loop re-dispatches with `resolution.type === 'approve'` and the
 * gate is skipped, so the same call can never be held twice.
 */
function withApproval(
  execute: ToolBinding['execute'],
  approval: ToolApprovalGate,
): ToolBinding['execute'] {
  return async (input, context) => {
    if (context.resolution?.type !== 'approve') {
      const interaction = await approval(input, context)
      if (interaction) return { type: 'interaction', interaction }
    }
    return execute(input, context)
  }
}

function assertNonEmpty(value: string, field: string): void {
  if (!value.trim()) throw new Error(`${field} must be a non-empty string`)
}

function validateBinding(binding: ToolBinding): void {
  assertNonEmpty(binding.bindingId, 'bindingId')
  assertNonEmpty(binding.providerId, 'providerId')
  if (!Number.isInteger(binding.version) || binding.version < 1) {
    throw new Error('version must be a positive integer')
  }
  assertNonEmpty(binding.spec.name, 'spec.name')
  assertNonEmpty(binding.spec.description, 'spec.description')
  if (binding.effect !== 'read' && binding.effect !== 'write' && binding.effect !== 'external') {
    throw new Error(`Tool "${binding.spec.name}" has invalid effect "${String(binding.effect)}"`)
  }
  if (
    !binding.spec.inputSchema ||
    typeof binding.spec.inputSchema !== 'object' ||
    binding.spec.inputSchema.type !== 'object'
  ) {
    throw new Error(`Tool "${binding.spec.name}" must define an object input schema`)
  }
}

export class ToolRegistry {
  readonly #byBindingId = new Map<string, RegisteredToolBinding>()
  readonly #byName = new Map<string, RegisteredToolBinding>()
  readonly #schemaCompiler: ToolSchemaCompiler

  constructor(bindings: readonly ToolBinding[] = [], options: ToolRegistryOptions = {}) {
    this.#schemaCompiler = options.schemaCompiler ?? defaultToolSchemaCompiler
    for (const binding of bindings) this.register(binding)
  }

  get schemaCompiler(): ToolSchemaCompiler {
    return this.#schemaCompiler
  }

  register(binding: ToolBinding): this {
    validateBinding(binding)
    if (this.#byBindingId.has(binding.bindingId)) {
      throw new Error(`Duplicate tool binding id "${binding.bindingId}"`)
    }
    if (this.#byName.has(binding.spec.name)) {
      throw new Error(`Duplicate model tool name "${binding.spec.name}"`)
    }
    const spec: ToolSpec = Object.freeze({
      name: binding.spec.name,
      description: binding.spec.description,
      inputSchema: deepFreezeJson(cloneJsonCompatible(binding.spec.inputSchema)),
    })
    let inputValidator: CompiledToolInputValidator
    try {
      inputValidator = this.#schemaCompiler.compile(spec.inputSchema, {
        bindingId: binding.bindingId,
        toolName: spec.name,
        version: binding.version,
      })
    } catch (error) {
      throw new ToolSchemaError({ ...binding, spec }, error)
    }
    const registered = Object.freeze({ ...binding, spec, inputValidator })
    this.#byBindingId.set(binding.bindingId, registered)
    this.#byName.set(binding.spec.name, registered)
    return this
  }

  getByBindingId(bindingId: string): RegisteredToolBinding | undefined {
    return this.#byBindingId.get(bindingId)
  }

  getByName(name: string): RegisteredToolBinding | undefined {
    return this.#byName.get(name)
  }

  list(): readonly RegisteredToolBinding[] {
    return [...this.#byBindingId.values()]
  }

  snapshot(): ToolBindingSnapshot[] {
    return this.list().map(toToolBindingSnapshot)
  }
}

export function createToolRegistry(
  bindings: readonly ToolBinding[] = [],
  options: ToolRegistryOptions = {},
): ToolRegistry {
  return new ToolRegistry(bindings, options)
}

export async function createToolRegistryFromProviders(
  providers: readonly ToolProvider[],
  options: ToolRegistryOptions = {},
): Promise<ToolRegistry> {
  const registry = new ToolRegistry([], options)
  for (const provider of providers) {
    const bindings = await provider.getTools()
    for (const binding of bindings) {
      if (binding.providerId !== provider.id) {
        throw new Error(
          `Tool binding "${binding.bindingId}" declares provider "${binding.providerId}" but was returned by "${provider.id}"`,
        )
      }
      registry.register(binding)
    }
  }
  return registry
}

export function defineTool(binding: DefineToolInput): ToolBinding {
  const normalized: ToolBinding = {
    bindingId:
      binding.bindingId ??
      `${binding.providerId ?? 'local'}:${binding.name}@${binding.version ?? 1}`,
    providerId: binding.providerId ?? 'local',
    version: binding.version ?? 1,
    effect: binding.effect ?? 'write',
    parallelSafe: binding.parallelSafe ?? false,
    spec: {
      name: binding.name,
      description: binding.description,
      inputSchema: binding.inputSchema,
    },
    execute: binding.approval ? withApproval(binding.execute, binding.approval) : binding.execute,
  }
  validateBinding(normalized)
  return normalized
}

export function toToolSpec(binding: ToolBinding | ToolBindingSnapshot): ToolSpec {
  return binding.spec
}

export function toToolBindingSnapshot(binding: ToolBinding): ToolBindingSnapshot {
  return {
    bindingId: binding.bindingId,
    providerId: binding.providerId,
    version: binding.version,
    effect: binding.effect,
    parallelSafe: binding.parallelSafe,
    spec: {
      name: binding.spec.name,
      description: binding.spec.description,
      inputSchema: cloneJsonCompatible(binding.spec.inputSchema),
    },
  }
}

export function normalizeToolRegistry(
  tools?: ToolCollection,
  options: ToolRegistryOptions = {},
): ToolRegistry {
  if (!tools) return new ToolRegistry([], options)
  return tools instanceof ToolRegistry ? tools : new ToolRegistry(tools, options)
}

export function serializeToolOutput(output: ToolOutput): string {
  if (output.parts.length === 0) return ''
  if (output.parts.length === 1) return serializeToolOutputPart(output.parts[0])
  return JSON.stringify(
    output.parts.map(part =>
      part.type === 'text'
        ? { type: 'text', text: part.text }
        : { type: 'image', mimeType: part.mimeType, uri: part.uri },
    ),
  )
}

export function serializeToolOutcome(outcome: ToolTerminalOutcome): string {
  return outcome.type === 'completed'
    ? serializeToolOutput(outcome.output)
    : JSON.stringify({ error: outcome.error })
}

function cloneJsonCompatible<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function deepFreezeJson<T>(value: T): T {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value
  for (const child of Object.values(value)) deepFreezeJson(child)
  return Object.freeze(value)
}

function serializeToolOutputPart(part: ToolOutputPart): string {
  switch (part.type) {
    case 'text':
      return part.text
    case 'image':
      return JSON.stringify({ image: { mimeType: part.mimeType, uri: part.uri } })
  }
}
