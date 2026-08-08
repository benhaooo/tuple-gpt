import { defaultToolSchemaCompiler } from '../schema/z-schema'
import type {
  CompiledToolInputValidator,
  RegisteredToolBinding,
  ToolBinding,
  ToolBindingSnapshot,
  ToolProvider,
  ToolSchemaCompiler,
  ToolSpec,
} from '../types/tool'
import { toToolBindingSnapshot, validateBinding } from './binding'
import { cloneJsonCompatible, deepFreezeJson } from './json'

export interface ToolRegistryOptions {
  schemaCompiler?: ToolSchemaCompiler
}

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

export function normalizeToolRegistry(
  tools?: ToolCollection,
  options: ToolRegistryOptions = {},
): ToolRegistry {
  if (!tools) return new ToolRegistry([], options)
  return tools instanceof ToolRegistry ? tools : new ToolRegistry(tools, options)
}
