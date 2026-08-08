import { describe, expect, it, vi } from 'vitest'
import {
  ToolRegistry,
  createToolRegistryFromProviders,
  defineTool,
  serializeToolOutput,
} from '../tools'

function binding(name: string, bindingId = `test:${name}@1`) {
  return defineTool({
    bindingId,
    providerId: 'test',
    version: 1,
    effect: 'read',
    parallelSafe: true,
    name,
    description: name,
    inputSchema: { type: 'object', properties: {} },
    execute: async () => ({ type: 'completed', output: { parts: [] } }),
  })
}

describe('ToolRegistry', () => {
  it('rejects duplicate binding ids and model names', () => {
    expect(() => new ToolRegistry([binding('one'), binding('two', 'test:one@1')])).toThrow(
      'Duplicate tool binding id',
    )
    expect(() => new ToolRegistry([binding('one'), binding('one', 'test:other@1')])).toThrow(
      'Duplicate model tool name',
    )
  })

  it('creates a serializable executor-free snapshot', () => {
    const registry = new ToolRegistry([binding('read_page')])
    expect(registry.snapshot()).toEqual([
      {
        bindingId: 'test:read_page@1',
        providerId: 'test',
        version: 1,
        effect: 'read',
        parallelSafe: true,
        spec: {
          name: 'read_page',
          description: 'read_page',
          inputSchema: { type: 'object', properties: {} },
        },
      },
    ])
    expect(JSON.stringify(registry.snapshot())).not.toContain('execute')
    expect(JSON.stringify(registry.snapshot())).not.toContain('inputValidator')
  })

  it('compiles each registered schema and supports compiler injection', () => {
    const validate = vi.fn(() => ({ success: true as const, value: {} }))
    const compile = vi.fn(() => ({ validate }))
    const registry = new ToolRegistry([binding('read_page')], {
      schemaCompiler: { compile },
    })

    expect(compile).toHaveBeenCalledTimes(1)
    expect(compile).toHaveBeenCalledWith(expect.anything(), {
      bindingId: 'test:read_page@1',
      toolName: 'read_page',
      version: 1,
    })
    expect(registry.getByName('read_page')?.inputValidator.validate({})).toMatchObject({
      success: true,
    })
  })

  it('freezes the registered schema so it cannot diverge from its validator', () => {
    const registry = new ToolRegistry([binding('read_page')])
    const registered = registry.getByName('read_page')!

    expect(Object.isFrozen(registered)).toBe(true)
    expect(Object.isFrozen(registered.spec)).toBe(true)
    expect(Object.isFrozen(registered.spec.inputSchema)).toBe(true)
    expect(() => {
      registered.spec.inputSchema.type = 'string'
    }).toThrow(TypeError)
  })

  it('rejects an invalid JSON Schema during registration', () => {
    const invalid = defineTool({
      bindingId: 'test:invalid@1',
      providerId: 'test',
      name: 'invalid',
      description: 'invalid',
      inputSchema: { type: 'object', required: 'value' },
      execute: async () => ({ type: 'completed', output: { parts: [] } }),
    })

    expect(() => new ToolRegistry([invalid])).toThrow('has an invalid input schema')
  })

  it('composes providers and enforces provider ownership', async () => {
    const registry = await createToolRegistryFromProviders([
      { id: 'test', getTools: () => [binding('read_page')] },
    ])
    expect(registry.getByName('read_page')?.bindingId).toBe('test:read_page@1')

    await expect(
      createToolRegistryFromProviders([{ id: 'other', getTools: () => [binding('read_page')] }]),
    ).rejects.toThrow('declares provider "test"')
  })

  it('holds a gated call once, then runs it after approval', async () => {
    const execute = vi.fn(async () => ({
      type: 'completed' as const,
      output: { parts: [{ type: 'text' as const, text: 'ran' }] },
    }))
    const approval = vi.fn((input: { action?: unknown }) =>
      input.action === 'close' ? { kind: 'approval', payload: { action: 'close' } } : undefined,
    )
    const gated = defineTool({
      bindingId: 'test:gated@1',
      providerId: 'test',
      name: 'gated',
      description: 'gated',
      inputSchema: { type: 'object', properties: {} },
      execute,
      approval,
    })
    const context = {
      toolCallId: 'call-1',
      bindingId: 'test:gated@1',
      signal: new AbortController().signal,
      attempt: 1,
    }

    // An un-gated input never reaches the approval payload builder's output.
    expect(await gated.execute({ action: 'reload' }, context)).toMatchObject({ type: 'completed' })
    expect(execute).toHaveBeenCalledTimes(1)

    expect(await gated.execute({ action: 'close' }, context)).toEqual({
      type: 'interaction',
      interaction: { kind: 'approval', payload: { action: 'close' } },
    })
    expect(execute).toHaveBeenCalledTimes(1)

    // Re-entry after approval skips the gate entirely, so the same call can never
    // be held twice — the check that makes gated tools terminate.
    expect(
      await gated.execute(
        { action: 'close' },
        {
          ...context,
          attempt: 2,
          resolution: { toolCallId: 'call-1', interactionId: 'i-1', type: 'approve' },
        },
      ),
    ).toMatchObject({ type: 'completed' })
    expect(execute).toHaveBeenCalledTimes(2)
    expect(approval).toHaveBeenCalledTimes(2)
  })

  it('serializes multipart output by reference, keeping image bytes out of the string', () => {
    expect(
      serializeToolOutput({
        parts: [
          { type: 'text', text: 'Screenshot' },
          {
            type: 'image',
            mimeType: 'image/png',
            data: 'iVBORw0KGgo=',
            uri: 'artifact://shot-1',
          },
        ],
      }),
    ).toBe(
      JSON.stringify([
        { type: 'text', text: 'Screenshot' },
        { type: 'image', mimeType: 'image/png', uri: 'artifact://shot-1' },
      ]),
    )
  })
})
