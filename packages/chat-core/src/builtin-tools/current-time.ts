import { defineTool } from '@tuple-gpt/ai-core'

export const currentTimeTool = defineTool({
  bindingId: 'builtin:current-time',
  providerId: 'builtin',
  version: 1,
  effect: 'read',
  parallelSafe: true,
  name: 'get_current_time',
  description: '获取当前日期和时间',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  execute: async () => ({
    type: 'completed',
    output: { parts: [{ type: 'text', text: new Date().toISOString() }] },
  }),
})
