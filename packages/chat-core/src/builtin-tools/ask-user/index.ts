import { defineTool } from '@tuple-gpt/ai-core'
import * as z from 'zod'

const inputSchema = z.strictObject({
  question: z.string().min(1).describe('要问用户的问题'),
  options: z
    .array(z.string().min(1))
    .min(1)
    .optional()
    .describe('可选项列表；不提供则用户自由输入'),
})

export const askUserTool = defineTool({
  bindingId: 'builtin:ask-user',
  providerId: 'builtin',
  version: 1,
  effect: 'write',
  parallelSafe: false,
  name: 'ask_user',
  description: '向用户提问并等待回答。可提供 options 让用户从选项中选择，省略则用户自由输入。',
  inputSchema,
  execute: input => ({
    type: 'interaction',
    interaction: {
      kind: 'ask_user',
      payload: { question: input.question, ...(input.options ? { options: input.options } : {}) },
    },
  }),
})
