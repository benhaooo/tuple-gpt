import ZSchema, { type JsonSchema } from 'z-schema'
import type {
  CompiledToolInputValidator,
  JsonObject,
  ToolSchemaCompileContext,
  ToolSchemaCompiler,
} from '../types/tool'

export const TOOL_SCHEMA_DIALECT = 'draft2020-12' as const
export const TOOL_SCHEMA_DIALECT_URI = 'https://json-schema.org/draft/2020-12/schema'

export class ZSchemaToolSchemaCompiler implements ToolSchemaCompiler {
  #schemaSequence = 0

  compile(
    rawSchema: Record<string, unknown>,
    _context: ToolSchemaCompileContext,
  ): CompiledToolInputValidator {
    const prepared = structuredClone(rawSchema) as JsonSchema & {
      $id?: string
      $schema?: string
    }
    const schemaId = `urn:tuple-gpt:tool-schema:${++this.#schemaSequence}`
    prepared.$schema = TOOL_SCHEMA_DIALECT_URI
    prepared.$id = schemaId

    const zSchema = ZSchema.create({
      safe: true,
      version: TOOL_SCHEMA_DIALECT,
      breakOnFirstError: true,
      reportPathAsArray: true,
      ignoreUnresolvableReferences: false,
      ignoreUnknownFormats: true,
      formatAssertions: true,
    })
    const schemaResult = zSchema.validateSchema(prepared)
    if (!schemaResult.valid) {
      throw new Error(serializeValidationError(schemaResult.err))
    }

    return {
      validate(input) {
        const result = zSchema.validate(input, schemaId)
        return result.valid
          ? { success: true, value: input as JsonObject }
          : { success: false, error: serializeValidationError(result.err) }
      },
    }
  }
}

export function createZSchemaToolSchemaCompiler(): ToolSchemaCompiler {
  return new ZSchemaToolSchemaCompiler()
}

export const defaultToolSchemaCompiler: ToolSchemaCompiler = createZSchemaToolSchemaCompiler()

function serializeValidationError(error: unknown): string {
  try {
    const serialized = JSON.stringify(error)
    if (serialized && serialized !== '{}') return serialized
  } catch {
    // Fall through to the standard string representation.
  }
  return error instanceof Error ? error.message : String(error)
}
