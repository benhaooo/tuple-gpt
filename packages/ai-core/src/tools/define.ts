import type { ToolApprovalGate, ToolBinding, ToolEffect } from '../types/tool'
import { validateBinding } from './binding'

/** 声明一个工具。只有 `name` / `description` / `inputSchema` 发给模型。 */
export interface DefineToolInput {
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
  /** 入参 JSON Schema，顶层必须是 `type: 'object'`。 */
  inputSchema: Record<string, unknown>
  /** 执行体，返回 `completed` / `failed` / `interaction`。 */
  execute: ToolBinding['execute']
  /** 审批门，返回 interaction 表示这次调用需要用户批准。 */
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
