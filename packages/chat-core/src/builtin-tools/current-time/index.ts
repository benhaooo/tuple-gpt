import { defineTool } from '@tuple-gpt/ai-core'
import * as z from 'zod'

const inputSchema = z.strictObject({})

export const currentTimeTool = defineTool({
  bindingId: 'builtin:current-time',
  providerId: 'builtin',
  version: 1,
  effect: 'read',
  parallelSafe: true,
  name: 'get_current_time',
  description: '获取当前日期和时间，返回 ISO 8601 格式的时间戳。无入参。',
  inputSchema,
  execute: () => ({
    type: 'completed',
    output: { parts: [{ type: 'text', text: new Date().toISOString() }] },
  }),
})
