import { createToolRegistryFromProviders, type ToolRegistry } from '@tuple-gpt/ai-core'
import { builtinToolProvider } from '@tuple-gpt/chat-core'
import { useMcpStore } from '#stores/mcp'
import { usePlatform } from './usePlatform'

/**
 * Vue components used to resolve interactive tool calls. The agent loop
 * surfaces a `reason` per suspended tool; the UI maps (toolName, reason)
 * to a Vue component name. Add new entries as new interactive tools land.
 */
const interactiveComponentByTool: Record<string, string> = {
  ask_user: 'ToolAskUser',
}

export function useToolRegistry() {
  const mcpStore = useMcpStore()
  const platform = usePlatform()

  /**
   * Every tool source is a `ToolProvider`, so registration, `providerId`
   * agreement and duplicate-name rejection all happen inside
   * `createToolRegistryFromProviders` rather than being re-implemented here.
   */
  function createRegistry(): Promise<ToolRegistry> {
    return createToolRegistryFromProviders([
      builtinToolProvider,
      ...platform.toolProviders,
      ...mcpStore.toolProviders,
    ])
  }

  function getInteractiveComponent(toolName: string): string | undefined {
    return interactiveComponentByTool[toolName]
  }

  return { createRegistry, getInteractiveComponent }
}
