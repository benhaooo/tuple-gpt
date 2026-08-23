import * as z from 'zod'
import { isZodSchema, toolInputJsonSchema } from '../schema/zod-schema'
import type {
  JsonObject,
  ToolBinding,
  ToolEffect,
  ToolExecutionContext,
  ToolExecutionResult,
  ToolInteractionRequest,
} from '../types/tool'
import { validateBinding } from './binding'
import { cloneJsonCompatible, deepFreezeJson } from './json'

/**
 * What a tool's input schema may be authored as.
 *
 * Zod is the format first-party tools should use. Raw JSON Schema exists for the
 * two cases that cannot be authored ahead of time: MCP tools, whose schema
 * arrives from the server at runtime, and snapshot replay, which rebuilds
 * bindings from persisted JSON.
 */
export type ToolInputSchema = z.ZodType | Record<string, unknown>

/**
 * The value `execute` receives. For a Zod schema this is the parsed output type,
 * so the callback gets real narrowing; for raw JSON Schema there is no static
 * type to recover, so it stays `JsonObject`.
 */
export type ToolInputOf<TSchema extends ToolInputSchema> = TSchema extends z.ZodType
  ? z.output<TSchema>
  : JsonObject

/** 声明一个工具。只有 `name` / `description` / `inputSchema` 发给模型。 */
export interface DefineToolInput<TSchema extends ToolInputSchema = ToolInputSchema> {
  /** 本地唯一标识，缺省 `${providerId}:${name}@${version}`。 */
  bindingId?: string
  /** 工具来源，缺省 `'local'`。 */
  providerId?: string
  /** 正整数，缺省 1。 */
  version?: number
  /** 副作用范围，缺省 `'write'`。只有 `'read'` 能进并发组。 */
  effect?: ToolEffect
  /** 是否可并发，缺省 `false`。仅 `effect === 'read'` 时生效。 */
  parallelSafe?: boolean
  /** 模型看到的名字，注册表内唯一。 */
  name: string
  /** 给模型的说明。 */
  description: string
  /**
   * 入参 schema。优先用 Zod：`z.strictObject({...})` 或 `z.discriminatedUnion(...)`，
   * 其静态类型即 `execute` 的第一个入参类型。
   *
   * 入参 schema 禁用 `.transform()` / `.default()` / `.refine()`：这些在 JSON Schema
   * 里不可表达，会让 MCP 与回放路径和实时路径产生分叉。前两者 Zod 会直接抛错。
   */
  inputSchema: TSchema
  /** 执行体，返回 `completed` / `failed` / `interaction`。入参已通过校验。 */
  execute: (
    input: ToolInputOf<TSchema>,
    context: ToolExecutionContext,
  ) => Promise<ToolExecutionResult> | ToolExecutionResult
  /** 审批门，返回 interaction 表示这次调用需要用户批准。 */
  approval?: (
    input: ToolInputOf<TSchema>,
    context: ToolExecutionContext,
  ) => Promise<ToolInteractionRequest | undefined> | ToolInteractionRequest | undefined
}

type ErasedExecute = ToolBinding['execute']

/**
 * Wraps `execute` with the approval handshake so every tool gets the re-entry
 * check for free. The gate runs only while the call is unapproved: once the user
 * approves, the loop re-dispatches with `resolution.type === 'approve'` and the
 * gate is skipped, so the same call can never be held twice.
 */
function withApproval(
  execute: ErasedExecute,
  approval: NonNullable<DefineToolInput['approval']>,
): ErasedExecute {
  return async (input, context) => {
    if (context.resolution?.type !== 'approve') {
      const interaction = await approval(input, context)
      if (interaction) return { type: 'interaction', interaction }
    }
    return execute(input, context)
  }
}

/**
 * Builds the model-facing spec, converting a Zod schema to JSON Schema only when
 * something actually reads `inputSchema`.
 *
 * The read happens when a transport formats a request body or when a snapshot is
 * taken, so a registered-but-unused tool never pays for the conversion. The
 * memo lives in this closure rather than on the object, which is why
 * `Object.freeze` downstream cannot break it.
 */
function createSpec(name: string, description: string, inputSchema: ToolInputSchema) {
  if (!isZodSchema(inputSchema)) {
    return { name, description, inputSchema }
  }

  let converted: Record<string, unknown> | undefined
  const spec = { name, description }
  Object.defineProperty(spec, 'inputSchema', {
    enumerable: true,
    configurable: true,
    get() {
      converted ??= deepFreezeJson(cloneJsonCompatible(toolInputJsonSchema(inputSchema)))
      return converted
    },
  })
  return spec as { name: string; description: string; inputSchema: Record<string, unknown> }
}

export function defineTool<TSchema extends ToolInputSchema>(
  binding: DefineToolInput<TSchema>,
): ToolBinding {
  // The callbacks are typed against the schema, but a binding has to be storable
  // in a heterogeneous registry, so the signature is erased here. Safe because
  // `ToolRegistry` validates every call against this same schema first.
  const execute = binding.execute as ErasedExecute
  const approval = binding.approval as NonNullable<DefineToolInput['approval']> | undefined

  const normalized: ToolBinding = {
    bindingId:
      binding.bindingId ??
      `${binding.providerId ?? 'local'}:${binding.name}@${binding.version ?? 1}`,
    providerId: binding.providerId ?? 'local',
    version: binding.version ?? 1,
    effect: binding.effect ?? 'write',
    parallelSafe: binding.parallelSafe ?? false,
    spec: createSpec(binding.name, binding.description, binding.inputSchema),
    execute: approval ? withApproval(execute, approval) : execute,
    ...(isZodSchema(binding.inputSchema) ? { zodSchema: binding.inputSchema } : {}),
  }
  validateBinding(normalized)
  return normalized
}
