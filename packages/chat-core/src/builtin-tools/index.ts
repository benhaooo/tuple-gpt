import type { ToolBinding, ToolProvider } from '@tuple-gpt/ai-core'
import { askUserTool } from './ask-user'
import { currentTimeTool } from './current-time'

export const builtinTools: ToolBinding[] = [currentTimeTool, askUserTool]

/**
 * `createToolRegistryFromProviders` rejects a binding whose `providerId` differs
 * from the provider that returned it, so this id must stay in sync with the
 * `providerId` each builtin tool declares.
 */
export const builtinToolProvider: ToolProvider = {
  id: 'builtin',
  getTools: () => builtinTools,
}

export { askUserTool, currentTimeTool }
