import type { ToolBinding, ToolBindingSnapshot, ToolSpec } from '../types/tool'
import { cloneJsonCompatible } from './json'

function assertNonEmpty(value: string, field: string): void {
  if (!value.trim()) throw new Error(`${field} must be a non-empty string`)
}

function isObjectSchema(schema: unknown): boolean {
  return (
    !!schema && typeof schema === 'object' && (schema as Record<string, unknown>).type === 'object'
  )
}

/**
 * Accepts a plain object schema, or a top-level `oneOf`/`anyOf` whose every
 * branch is one.
 *
 * The union form is what a discriminated union serializes to, and it carries no
 * top-level `type` — `z.discriminatedUnion()` emits bare `oneOf`. Providers
 * accept that; only this check needed loosening.
 */
function assertJsonObjectSchema(schema: unknown, toolName: string): void {
  if (isObjectSchema(schema)) return

  const branches =
    (schema as Record<string, unknown> | null)?.oneOf ??
    (schema as Record<string, unknown> | null)?.anyOf
  if (Array.isArray(branches) && branches.length > 0 && branches.every(isObjectSchema)) return

  throw new Error(`Tool "${toolName}" must define an object input schema`)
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
  // A Zod-authored binding is structurally guaranteed by its schema, and reading
  // `spec.inputSchema` here would force the lazy conversion at declaration time.
  if (binding.zodSchema) return
  assertJsonObjectSchema(binding.spec.inputSchema, binding.spec.name)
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
      // A snapshot is persisted as JSON, so this is a genuine evaluation point
      // for a lazy Zod-backed spec.
      inputSchema: cloneJsonCompatible(binding.spec.inputSchema),
    },
  }
}
