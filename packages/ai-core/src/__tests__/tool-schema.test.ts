import { afterEach, describe, expect, it, vi } from 'vitest'
import { createZSchemaToolSchemaCompiler } from '../schema/z-schema'
import type { ToolSchemaCompiler } from '../types'

const context = { bindingId: 'test:tool@1', toolName: 'tool', version: 1 }

function compile(compiler: ToolSchemaCompiler, schema: Record<string, unknown>) {
  return compiler.compile(schema, context)
}

describe('z-schema tool input validation', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('validates common tool unions without eval or Function', () => {
    vi.stubGlobal('eval', () => {
      throw new Error('eval is forbidden')
    })
    vi.stubGlobal(
      'Function',
      new Proxy(Function, {
        construct() {
          throw new Error('Function constructor is forbidden')
        },
        apply() {
          throw new Error('Function constructor is forbidden')
        },
      }),
    )

    const validator = compile(createZSchemaToolSchemaCompiler(), {
      type: 'object',
      anyOf: [
        {
          properties: { action: { const: 'close' }, tabId: { type: 'integer', minimum: 0 } },
          required: ['action', 'tabId'],
          additionalProperties: false,
        },
        {
          properties: { action: { const: 'navigate' }, url: { type: 'string' } },
          required: ['action', 'url'],
          additionalProperties: false,
        },
      ],
    })

    expect(validator.validate({ action: 'close', tabId: 3 }).success).toBe(true)
    expect(validator.validate({ action: 'close', tabId: -1 }).success).toBe(false)
  })

  it('supports local refs and rejects extra properties', () => {
    const validator = compile(createZSchemaToolSchemaCompiler(), {
      type: 'object',
      $defs: { id: { type: 'integer', minimum: 0 } },
      properties: { tabId: { $ref: '#/$defs/id' } },
      required: ['tabId'],
      additionalProperties: false,
    })

    expect(validator.validate({ tabId: 1 }).success).toBe(true)
    const invalid = validator.validate({ tabId: 1, script: 'alert(1)' })
    expect(invalid.success).toBe(false)
    if (!invalid.success) expect(invalid.error).toContain('Additional properties not allowed')
  })

  it('does not mutate the source schema', () => {
    const compiler = createZSchemaToolSchemaCompiler()
    const schema = Object.freeze({
      type: 'object',
      properties: Object.freeze({ value: Object.freeze({ type: 'string' }) }),
      required: Object.freeze(['value']),
    }) as unknown as Record<string, unknown>

    compile(compiler, schema)

    expect(schema).not.toHaveProperty('$id')
    expect(schema).not.toHaveProperty('$schema')
  })

  it('rejects malformed schemas and external refs during compilation', () => {
    const compiler = createZSchemaToolSchemaCompiler()
    expect(() =>
      compile(compiler, {
        type: 'object',
        required: 'tabId',
      }),
    ).toThrow()
    expect(() =>
      compile(compiler, {
        type: 'object',
        properties: { value: { $ref: 'https://example.com/value.schema.json' } },
      }),
    ).toThrow()
    expect(() =>
      compile(compiler, {
        type: 'object',
        properties: {
          metadata: { const: { $ref: 'https://example.com/not-a-schema' } },
        },
      }),
    ).not.toThrow()
    expect(() =>
      compile(compiler, {
        type: 'object',
        properties: { value: { type: 'string', pattern: '^(a+)+$' } },
      }),
    ).toThrow()
  })

  it('respects modern format annotation semantics', () => {
    const validator = compile(createZSchemaToolSchemaCompiler(), {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: { email: { type: 'string', format: 'email' } },
      required: ['email'],
    })

    expect(validator.validate({ email: 'not-an-email' }).success).toBe(true)
  })

  it('always applies 2020-12 semantics regardless of the declared draft', () => {
    const validator = compile(createZSchemaToolSchemaCompiler(), {
      $schema: 'http://json-schema.org/draft-07/schema#',
      type: 'object',
      definitions: { number: { type: 'number' } },
      properties: {
        value: { $ref: '#/definitions/number', maximum: 5 },
      },
      required: ['value'],
    })

    expect(validator.validate({ value: 10 }).success).toBe(false)
    expect(() =>
      compile(createZSchemaToolSchemaCompiler(), {
        $schema: 'http://json-schema.org/draft-07/schema#',
        type: 'object',
        properties: {
          values: {
            type: 'array',
            items: [{ type: 'string' }, { type: 'number' }],
          },
        },
      }),
    ).toThrow()
  })
})
