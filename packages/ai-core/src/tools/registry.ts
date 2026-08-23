import { createZodToolInputValidator } from '../schema/zod-schema'
import type {
  CompiledToolInputValidator,
  JsonObject,
  RegisteredToolBinding,
  ToolBinding,
  ToolBindingSnapshot,
  ToolProvider,
  ToolSpec,
} from '../types/tool'
import { toToolBindingSnapshot, validateBinding } from './binding'
import { cloneJsonCompatible, deepFreezeJson } from './json'

export type ToolCollection = readonly ToolBinding[] | ToolRegistry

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

/**
 * The validator for a tool declared with a plain JSON Schema, i.e. one whose
 * schema we did not author: currently MCP tools, and a replayed binding whose
 * live counterpart is gone.
 *
 * It accepts anything object-shaped, by decision rather than omission. The
 * schema came from the MCP server, and the server validates the arguments it
 * receives — checking them here would re-run the owner's own check against a
 * second-hand copy of its schema, and disagree with it whenever the server used
 * a dialect feature we read differently. Its rejection is also the better
 * message, since it comes from the party that defines the tool.
 *
 * Object-ness is not re-checked: `parseToolArguments` establishes it before the
 * validator is reached, and it is restated here only as the `JsonObject` cast.
 * Authored tools do not take this path — a Zod schema is validated in full.
 */
const passThroughValidator: CompiledToolInputValidator = {
  validate: input => ({ success: true, value: input as JsonObject }),
}

/**
 * Freezes the model-facing spec without forcing a Zod conversion.
 *
 * A JSON-authored schema is cloned and frozen up front — it is already a plain
 * object, so there is nothing to defer. A Zod-authored one is exposed as a
 * getter that delegates to the binding's own memoized getter, so the conversion
 * still happens at most once, and only when a transport or snapshot reads it.
 */
function createRegisteredSpec(binding: ToolBinding): ToolSpec {
  if (!binding.zodSchema) {
    return Object.freeze({
      name: binding.spec.name,
      description: binding.spec.description,
      inputSchema: deepFreezeJson(cloneJsonCompatible(binding.spec.inputSchema)),
    })
  }

  const spec = { name: binding.spec.name, description: binding.spec.description }
  Object.defineProperty(spec, 'inputSchema', {
    enumerable: true,
    configurable: false,
    get: () => binding.spec.inputSchema,
  })
  return Object.freeze(spec) as ToolSpec
}

export class ToolRegistry {
  readonly #byBindingId = new Map<string, RegisteredToolBinding>()
  readonly #byName = new Map<string, RegisteredToolBinding>()

  constructor(bindings: readonly ToolBinding[] = []) {
    for (const binding of bindings) this.register(binding)
  }

  register(binding: ToolBinding): this {
    validateBinding(binding)
    if (this.#byBindingId.has(binding.bindingId)) {
      throw new Error(`Duplicate tool binding id "${binding.bindingId}"`)
    }
    if (this.#byName.has(binding.spec.name)) {
      throw new Error(`Duplicate model tool name "${binding.spec.name}"`)
    }

    // A JSON-authored spec is cloned here, so a schema that cannot round-trip
    // through JSON — a circular `$ref` object from an MCP server — fails as this
    // one tool rather than as an opaque error later.
    let spec: ToolSpec
    try {
      spec = createRegisteredSpec(binding)
    } catch (error) {
      throw new ToolSchemaError(binding, error)
    }

    // A Zod-authored tool is validated against the Zod schema itself, not its
    // JSON Schema projection, so `execute` receives the value its static type
    // describes. It also keeps registration off `spec.inputSchema`, which is
    // what preserves the lazy conversion.
    const inputValidator = binding.zodSchema
      ? createZodToolInputValidator(binding.zodSchema)
      : passThroughValidator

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

export function createToolRegistry(bindings: readonly ToolBinding[] = []): ToolRegistry {
  return new ToolRegistry(bindings)
}

export async function createToolRegistryFromProviders(
  providers: readonly ToolProvider[],
): Promise<ToolRegistry> {
  const registry = new ToolRegistry()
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

export function normalizeToolRegistry(tools?: ToolCollection): ToolRegistry {
  if (!tools) return new ToolRegistry()
  return tools instanceof ToolRegistry ? tools : new ToolRegistry(tools)
}
