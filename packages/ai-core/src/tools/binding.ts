import type { ToolBinding, ToolBindingSnapshot, ToolSpec } from '../types/tool'
import { cloneJsonCompatible } from './json'

function assertNonEmpty(value: string, field: string): void {
  if (!value.trim()) throw new Error(`${field} must be a non-empty string`)
}

/**
 * Structural checks every binding must pass. Runs twice on purpose: once in
 * `defineTool`, so a malformed declaration fails where it is written, and again
 * in `ToolRegistry.register`, which also accepts hand-built bindings.
 */
export function validateBinding(binding: ToolBinding): void {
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
