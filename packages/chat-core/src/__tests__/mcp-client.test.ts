import { afterEach, describe, expect, it, vi } from 'vitest'
import { McpClient } from '../services/mcp-client'

describe('McpClient', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('sends the already parsed tool arguments without reparsing or fallback', async () => {
    const requests: Array<Record<string, unknown>> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        const request = JSON.parse(String(init?.body)) as Record<string, unknown>
        requests.push(request)
        const method = request.method
        const result =
          method === 'initialize'
            ? { protocolVersion: '2025-03-26', capabilities: {}, serverInfo: { name: 'test' } }
            : method === 'tools/list'
              ? {
                  tools: [
                    {
                      name: 'lookup',
                      inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
                    },
                  ],
                }
              : method === 'tools/call'
                ? { content: [{ type: 'text', text: 'ok' }] }
                : {}
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }), {
          headers: { 'Content-Type': 'application/json' },
        })
      }),
    )

    const client = new McpClient('https://mcp.example.test')
    await client.connect()
    await expect(client.listTools()).resolves.toEqual([
      {
        name: 'lookup',
        description: 'MCP tool "lookup".',
        parameters: { type: 'object', properties: { query: { type: 'string' } } },
      },
    ])
    const args = { query: 'value', nested: { enabled: true } }
    await expect(client.callTool('lookup', args)).resolves.toBe('ok')

    expect(requests.find(request => request.method === 'tools/call')).toMatchObject({
      params: { name: 'lookup', arguments: args },
    })
  })

  it('rejects an MCP discovery response that exceeds the tool count limit', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        const request = JSON.parse(String(init?.body)) as Record<string, unknown>
        const result =
          request.method === 'initialize'
            ? { protocolVersion: '2025-03-26', capabilities: {}, serverInfo: { name: 'test' } }
            : request.method === 'tools/list'
              ? {
                  tools: Array.from({ length: 129 }, (_, index) => ({
                    name: `tool_${index}`,
                    inputSchema: { type: 'object', properties: {} },
                  })),
                }
              : {}
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }), {
          headers: { 'Content-Type': 'application/json' },
        })
      }),
    )

    const client = new McpClient('https://mcp.example.test')
    await client.connect()
    await expect(client.listTools()).rejects.toThrow('128 tool limit')
  })
})
