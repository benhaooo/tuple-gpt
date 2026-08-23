import * as z from 'zod'
import { BrowserTabTargetSchema } from '../core'
import { textBlock } from '@tuple-gpt/ai-core'
import type { JsonObject, JsonValue, ToolExecutionResult } from '@tuple-gpt/ai-core'

/**
 * ai-core 的 `createToolRegistryFromProviders` 会强制 `ToolProvider.id` 和每个 binding 的
 * `providerId` 相等，不等就在注册时抛错。两边引用同一个常量才不会漂。
 */
export const BrowserAgentProviderId = 'browser-agent'

export function json(value: unknown): JsonValue {
  return JSON.parse(JSON.stringify(value)) as JsonValue
}

/**
 * 给一个能力的入参前面加上 tab 定位字段——除 `browser_list_tabs` 外每个工具
 * 都得说清操作哪个 tab。
 *
 * `.extend` 保持 strict，多余的键仍然会被拒绝。
 */
export function withTabTarget<TShape extends z.core.$ZodShape>(schema: z.ZodObject<TShape>) {
  return BrowserTabTargetSchema.extend(schema.shape)
}

/**
 * 把工具入参拆成三份：定位用的 `tabId`、防陈旧用的 `guard`、以及能力自己的入参。
 *
 * 每个页面工具的入参都带这三类字段，但编译器透过 discriminated union 看不出来，
 * 所以断言集中在这一处。
 */
export function splitTabTarget<TInput>(input: unknown): {
  tabId: number
  guard: { expectedDocumentId?: string; expectedRevision?: number }
  rest: TInput
} {
  const { tabId, expectedDocumentId, expectedRevision, ...rest } = input as JsonObject & {
    tabId: number
    expectedDocumentId?: string
    expectedRevision?: number
  }
  return {
    tabId,
    guard: {
      ...(expectedDocumentId ? { expectedDocumentId } : {}),
      ...(expectedRevision === undefined ? {} : { expectedRevision }),
    },
    rest: rest as TInput,
  }
}

/** 大多数工具的返回：整个能力输出作为一个 text part。 */
export function toolResult(tabId: number, result: unknown): ToolExecutionResult {
  return { type: 'completed', output: { parts: [textBlock(json({ tabId, result }))] } }
}
