import { describe, expect, it } from 'vitest'
import { getToolCallInput } from '../transport/providers/tool-input'
import type { ToolCallContentPart } from '../types'

function part(overrides: Partial<ToolCallContentPart> = {}): ToolCallContentPart {
  return {
    type: 'tool_call',
    toolCall: { id: 'call-1', name: 'lookup', arguments: '{malformed' },
    status: 'failed',
    attempt: 1,
    ...overrides,
  }
}

describe('historical tool input materialization', () => {
  it('prefers durable parsed input over the provider argument string', () => {
    expect(getToolCallInput(part({ parsedInput: { query: 'persisted' } }))).toEqual({
      query: 'persisted',
    })
  })

  it('keeps malformed failed calls serializable for structured providers', () => {
    expect(getToolCallInput(part())).toEqual({})
  })
})
