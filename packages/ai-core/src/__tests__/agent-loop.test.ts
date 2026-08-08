import { describe, expect, it, vi } from 'vitest'
import type { Message, StreamEvent, ToolBinding } from '../types'
import { defineTool } from '../tools'
import { runAgentLoop } from '../agent/agent-loop'
import type { Transport } from '../transport'

const provider = { type: 'openai' as const, apiKey: 'test', model: 'test' }

function createMockTransport(rounds: StreamEvent[][]): Transport {
  let round = 0
  return {
    async *stream() {
      yield* rounds[round++] ?? []
    },
  }
}

async function collect(iterable: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
  const events: StreamEvent[] = []
  for await (const event of iterable) events.push(event)
  return events
}

function calls(...values: Array<{ id: string; name: string; args?: string }>): StreamEvent[] {
  return [
    ...values.flatMap(value => [
      { type: 'tool_call_start' as const, toolCall: { id: value.id, name: value.name } },
      {
        type: 'tool_call_delta' as const,
        toolCallId: value.id,
        arguments: value.args ?? '{}',
      },
      { type: 'tool_call_end' as const, toolCallId: value.id },
    ]),
    { type: 'finish' as const, finishReason: 'tool_calls' as const },
  ]
}

function tool(
  name: string,
  effect: 'read' | 'write',
  execute: ToolBinding['execute'],
  inputSchema: Record<string, unknown> = { type: 'object', properties: {} },
): ToolBinding {
  return defineTool({
    bindingId: `test:${name}@1`,
    providerId: 'test',
    version: 1,
    effect,
    parallelSafe: effect === 'read',
    name,
    description: name,
    inputSchema,
    execute,
  })
}

function pendingHistory(bindingId = 'test:write@1'): Message[] {
  return [
    { role: 'user', content: [{ type: 'text', text: 'go' }] },
    {
      role: 'assistant',
      content: [
        {
          type: 'tool_call',
          toolCall: { id: 'tc1', name: 'write', bindingId, arguments: '{}' },
          status: 'awaiting',
          interaction: { interactionId: 'interaction-1', kind: 'permission' },
          attempt: 1,
        },
      ],
    },
  ]
}

describe('runAgentLoop tool scheduling', () => {
  it('executes reads concurrently and writes serially in model order', async () => {
    const started: string[] = []
    const release: Array<() => void> = []
    const read = (name: string) =>
      tool(name, 'read', async () => {
        started.push(name)
        await new Promise<void>(resolve => release.push(resolve))
        return { type: 'completed', output: { parts: [{ type: 'text', text: name }] } }
      })
    const writes: string[] = []
    const write = (name: string) =>
      tool(name, 'write', async () => {
        writes.push(name)
        return { type: 'completed', output: { parts: [{ type: 'text', text: name }] } }
      })

    const messages: Message[] = [{ role: 'user', content: [{ type: 'text', text: 'go' }] }]
    const promise = collect(
      runAgentLoop({
        messages,
        provider,
        transport: createMockTransport([
          calls(
            { id: 'r1', name: 'read_a' },
            { id: 'r2', name: 'read_b' },
            { id: 'w1', name: 'write_a' },
            { id: 'w2', name: 'write_b' },
          ),
          [{ type: 'finish', finishReason: 'stop' }],
        ]),
        tools: [read('read_a'), read('read_b'), write('write_a'), write('write_b')],
      }),
    )

    await vi.waitFor(() => expect(started).toEqual(['read_a', 'read_b']))
    expect(writes).toEqual([])
    release.splice(0).forEach(resolve => resolve())
    await promise
    expect(writes).toEqual(['write_a', 'write_b'])
  })

  it('stops executing every later call after an interaction', async () => {
    const invoked: string[] = []
    const bindings = [
      tool('before', 'read', async () => {
        invoked.push('before')
        return { type: 'completed', output: { parts: [{ type: 'text', text: 'before' }] } }
      }),
      tool('gate', 'write', async () => {
        invoked.push('gate')
        return {
          type: 'interaction',
          interaction: { kind: 'permission', payload: { risk: 'write' } },
        }
      }),
      tool('later_read', 'read', async () => {
        invoked.push('later_read')
        return { type: 'completed', output: { parts: [{ type: 'text', text: 'later' }] } }
      }),
      tool('later_write', 'write', async () => {
        invoked.push('later_write')
        return { type: 'completed', output: { parts: [{ type: 'text', text: 'later' }] } }
      }),
    ]
    const messages: Message[] = [{ role: 'user', content: [{ type: 'text', text: 'go' }] }]
    const events = await collect(
      runAgentLoop({
        messages,
        provider,
        transport: createMockTransport([
          calls(
            { id: 'r1', name: 'before' },
            { id: 'w1', name: 'gate' },
            { id: 'r2', name: 'later_read' },
            { id: 'w2', name: 'later_write' },
          ),
        ]),
        tools: bindings,
      }),
    )

    expect(invoked).toEqual(['before', 'gate'])
    expect(events.filter(event => event.type === 'tool_result')).toHaveLength(1)
    expect(events.find(event => event.type === 'tool_interaction_required')).toMatchObject({
      toolCallId: 'w1',
      interactionId: expect.any(String),
      interaction: { interactionId: expect.any(String), kind: 'permission' },
    })
    const toolParts = messages[1].content.filter(part => part.type === 'tool_call')
    expect(toolParts.map(part => part.status)).toEqual([
      'resolved',
      'awaiting',
      'pending',
      'pending',
    ])
  })

  it('persists completed siblings when a read interaction occurs', async () => {
    const write = vi.fn(async () => ({
      type: 'completed' as const,
      output: { parts: [{ type: 'text' as const, text: 'write' }] },
    }))
    const messages: Message[] = [{ role: 'user', content: [{ type: 'text', text: 'go' }] }]
    const events = await collect(
      runAgentLoop({
        messages,
        provider,
        transport: createMockTransport([
          calls(
            { id: 'r1', name: 'ok' },
            { id: 'r2', name: 'ask' },
            { id: 'w1', name: 'later_write' },
          ),
        ]),
        tools: [
          tool('ok', 'read', async () => ({
            type: 'completed',
            output: { parts: [{ type: 'text', text: '{"found":true}' }] },
          })),
          tool('ask', 'read', async () => ({
            type: 'interaction',
            interaction: { kind: 'ask_user', message: 'Which one?' },
          })),
          tool('later_write', 'write', write),
        ],
      }),
    )

    expect(events.find(event => event.type === 'tool_result')).toMatchObject({
      toolCallId: 'r1',
      result: '{"found":true}',
      output: { parts: [{ type: 'text' }] },
    })
    const ok = messages[1].content.find(
      part => part.type === 'tool_call' && part.toolCall.id === 'r1',
    )
    expect(ok).toMatchObject({ status: 'resolved', result: '{"found":true}' })
    expect(write).not.toHaveBeenCalled()
  })

  it('does not execute a later read group after a write interaction', async () => {
    const laterRead = vi.fn(async () => ({
      type: 'completed' as const,
      output: { parts: [{ type: 'text' as const, text: 'later' }] },
    }))
    const messages: Message[] = [{ role: 'user', content: [{ type: 'text', text: 'go' }] }]

    await collect(
      runAgentLoop({
        messages,
        provider,
        transport: createMockTransport([
          calls({ id: 'gate', name: 'gate' }, { id: 'later', name: 'later_read' }),
        ]),
        tools: [
          tool('gate', 'write', async () => ({
            type: 'interaction',
            interaction: { kind: 'permission' },
          })),
          tool('later_read', 'read', laterRead),
        ],
      }),
    )

    expect(laterRead).not.toHaveBeenCalled()
  })

  it('rejects malformed JSON and schema violations before execute', async () => {
    const execute = vi.fn(async () => ({
      type: 'completed' as const,
      output: { parts: [{ type: 'text' as const, text: 'no' }] },
    }))
    const messages: Message[] = [{ role: 'user', content: [{ type: 'text', text: 'go' }] }]
    const events = await collect(
      runAgentLoop({
        messages,
        provider,
        transport: createMockTransport([
          calls(
            { id: 'bad-json', name: 'lookup', args: '{bad' },
            { id: 'bad-schema', name: 'lookup', args: '{"tabId":"x"}' },
          ),
          [{ type: 'finish', finishReason: 'stop' }],
        ]),
        tools: [
          tool('lookup', 'read', execute, {
            type: 'object',
            properties: { tabId: { type: 'integer' } },
            required: ['tabId'],
            additionalProperties: false,
          }),
        ],
      }),
    )

    expect(execute).not.toHaveBeenCalled()
    expect(events.filter(event => event.type === 'tool_result')).toEqual([
      expect.objectContaining({ toolCallId: 'bad-json', isError: true }),
      expect.objectContaining({ toolCallId: 'bad-schema', isError: true }),
    ])
  })

  it('resumes approve with the same binding and increments attempt', async () => {
    const seen: unknown[] = []
    const binding = tool('write', 'write', async (_input, context) => {
      seen.push({ attempt: context.attempt, resolution: context.resolution?.type })
      return { type: 'completed', output: { parts: [{ type: 'text', text: 'ok' }] } }
    })
    const messages = pendingHistory(binding.bindingId)
    const events = await collect(
      runAgentLoop({
        messages,
        provider,
        transport: createMockTransport([[{ type: 'finish', finishReason: 'stop' }]]),
        tools: [binding],
        resolutions: [{ toolCallId: 'tc1', interactionId: 'interaction-1', type: 'approve' }],
      }),
    )

    expect(seen).toEqual([{ attempt: 2, resolution: 'approve' }])
    expect(events.find(event => event.type === 'tool_result')).toMatchObject({
      toolCallId: 'tc1',
      result: 'ok',
    })
  })

  it('applies supplied output without invoking the executor', async () => {
    const execute = vi.fn()
    const binding = tool('write', 'write', execute)
    const messages = pendingHistory(binding.bindingId)
    const events = await collect(
      runAgentLoop({
        messages,
        provider,
        transport: createMockTransport([[{ type: 'finish', finishReason: 'stop' }]]),
        tools: [binding],
        resolutions: [
          {
            toolCallId: 'tc1',
            interactionId: 'interaction-1',
            type: 'output',
            output: { parts: [{ type: 'text', text: JSON.stringify({ accepted: true }) }] },
          },
        ],
      }),
    )

    expect(execute).not.toHaveBeenCalled()
    expect(events.find(event => event.type === 'tool_result')).toMatchObject({
      result: '{"accepted":true}',
    })
  })

  it('creates a new interaction id when an approved call asks again', async () => {
    const binding = tool('write', 'write', async () => ({
      type: 'interaction',
      interaction: { kind: 'permission', message: 'Confirm again' },
    }))
    const messages = pendingHistory(binding.bindingId)
    const events = await collect(
      runAgentLoop({
        messages,
        provider,
        transport: createMockTransport([]),
        tools: [binding],
        resolutions: [{ toolCallId: 'tc1', interactionId: 'interaction-1', type: 'approve' }],
      }),
    )

    expect(events.find(event => event.type === 'tool_interaction_required')).toMatchObject({
      type: 'tool_interaction_required',
      interactionId: expect.any(String),
      interaction: { interactionId: expect.any(String), kind: 'permission' },
    })
    const event = events.find(event => event.type === 'tool_interaction_required')
    if (!event) throw new Error('Expected interaction event')
    expect(event.type === 'tool_interaction_required' && event.interactionId).not.toBe(
      'interaction-1',
    )
  })

  it('persists validated input and reuses it without reparsing on resume', async () => {
    const seen: Array<{ input: unknown; attempt: number; resolution?: string }> = []
    const binding = tool(
      'confirm_value',
      'write',
      async (input, context) => {
        seen.push({
          input: structuredClone(input),
          attempt: context.attempt,
          resolution: context.resolution?.type,
        })
        return context.resolution?.type === 'approve'
          ? {
              type: 'completed',
              output: { parts: [{ type: 'text', text: JSON.stringify(input) }] },
            }
          : {
              type: 'interaction',
              interaction: { kind: 'permission', interactionId: 'confirm-value-1' },
            }
      },
      {
        type: 'object',
        properties: { value: { type: 'string' } },
        required: ['value'],
        additionalProperties: false,
      },
    )
    const messages: Message[] = [{ role: 'user', content: [{ type: 'text', text: 'go' }] }]

    const firstEvents = await collect(
      runAgentLoop({
        messages,
        provider,
        transport: createMockTransport([
          calls({ id: 'confirm-call', name: 'confirm_value', args: '{"value":"original"}' }),
        ]),
        tools: [binding],
      }),
    )

    const part = messages[1].content.find(
      candidate => candidate.type === 'tool_call' && candidate.toolCall.id === 'confirm-call',
    )
    expect(part).toMatchObject({
      bindingVersion: 1,
      parsedInput: { value: 'original' },
      status: 'awaiting',
      attempt: 1,
      interaction: { interactionId: 'confirm-value-1' },
    })
    expect(
      firstEvents
        .filter(event => event.type === 'tool_call_state')
        .map(event => event.state.status),
    ).toEqual(['running', 'awaiting'])

    if (!part || part.type !== 'tool_call') throw new Error('Expected tool call part')
    // A restored provider argument string is not authoritative after the
    // validated input has been persisted.
    part.toolCall.arguments = '{malformed-after-refresh'

    const resumedEvents = await collect(
      runAgentLoop({
        messages,
        provider,
        transport: createMockTransport([[{ type: 'finish', finishReason: 'stop' }]]),
        tools: [binding],
        resolutions: [
          {
            toolCallId: 'confirm-call',
            interactionId: 'confirm-value-1',
            type: 'approve',
          },
        ],
      }),
    )

    expect(seen).toEqual([
      { input: { value: 'original' }, attempt: 1, resolution: undefined },
      { input: { value: 'original' }, attempt: 2, resolution: 'approve' },
    ])
    expect(part).toMatchObject({
      bindingVersion: 1,
      parsedInput: { value: 'original' },
      status: 'resolved',
      attempt: 2,
      resolution: {
        toolCallId: 'confirm-call',
        interactionId: 'confirm-value-1',
        type: 'approve',
      },
      output: { parts: [{ type: 'text', text: JSON.stringify({ value: 'original' }) }] },
    })
    expect(resumedEvents.some(event => event.type === 'tool_result')).toBe(true)
  })

  it('executes calls deferred behind an interaction after approval', async () => {
    const invoked: string[] = []
    const gate = tool('gate', 'write', async (_input, context) => {
      invoked.push(`gate:${context.resolution?.type ?? 'initial'}`)
      return context.resolution?.type === 'approve'
        ? { type: 'completed', output: { parts: [{ type: 'text', text: 'approved' }] } }
        : {
            type: 'interaction',
            interaction: { kind: 'permission', interactionId: 'gate-interaction' },
          }
    })
    const later = tool('later', 'write', async () => {
      invoked.push('later')
      return { type: 'completed', output: { parts: [{ type: 'text', text: 'later' }] } }
    })
    const messages: Message[] = [{ role: 'user', content: [{ type: 'text', text: 'go' }] }]

    await collect(
      runAgentLoop({
        messages,
        provider,
        transport: createMockTransport([
          calls({ id: 'gate-call', name: 'gate' }, { id: 'later-call', name: 'later' }),
        ]),
        tools: [gate, later],
      }),
    )
    expect(invoked).toEqual(['gate:initial'])

    const resumed = await collect(
      runAgentLoop({
        messages,
        provider,
        transport: createMockTransport([[{ type: 'finish', finishReason: 'stop' }]]),
        tools: [gate, later],
        resolutions: [
          {
            toolCallId: 'gate-call',
            interactionId: 'gate-interaction',
            type: 'approve',
          },
        ],
      }),
    )

    expect(invoked).toEqual(['gate:initial', 'gate:approve', 'later'])
    expect(resumed.filter(event => event.type === 'tool_result')).toHaveLength(2)
  })

  it('ignores a resolution for a stale interaction id', async () => {
    const execute = vi.fn()
    const binding = tool('write', 'write', execute)
    const messages = pendingHistory(binding.bindingId)
    const events = await collect(
      runAgentLoop({
        messages,
        provider,
        transport: createMockTransport([]),
        tools: [binding],
        resolutions: [{ toolCallId: 'tc1', interactionId: 'stale', type: 'approve' }],
      }),
    )

    expect(events).toEqual([])
    expect(execute).not.toHaveBeenCalled()
    expect(messages[1].content[0]).toMatchObject({
      status: 'awaiting',
      interaction: { interactionId: 'interaction-1' },
    })
  })
})
