import { defineTool } from '@tuple-gpt/ai-core'

export const askUserTool = defineTool({
  bindingId: 'builtin:ask-user',
  providerId: 'builtin',
  version: 1,
  effect: 'write',
  parallelSafe: false,
  name: 'ask_user',
  description: '向用户提问并等待回答，可提供选项供用户选择',
  inputSchema: {
    type: 'object',
    properties: {
      question: { type: 'string', description: '要问用户的问题' },
      options: {
        type: 'array',
        items: { type: 'string' },
        description: '可选项列表（可选；不提供则用户自由输入）',
      },
    },
    required: ['question'],
  },
  execute: async input => ({
    type: 'interaction',
    interaction: { kind: 'ask_user', payload: input },
  }),
})
