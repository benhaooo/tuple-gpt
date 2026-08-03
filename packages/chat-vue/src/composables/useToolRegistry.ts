import { computed } from 'vue'
import { ToolRegistry, type ToolBinding } from '@tuple-gpt/ai-core'
import { builtinTools } from '@tuple-gpt/chat-core'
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

  const activeTools = computed<ToolBinding[]>(() => {
    const hostTools = platform.toolProviders.flatMap(provider => {
      const tools = provider.getTools()
      if (tools instanceof Promise) {
        throw new Error(`Tool provider "${provider.id}" must be resolved before rendering`)
      }
      return [...tools]
    })
    const tools = [...builtinTools, ...hostTools, ...mcpStore.allTools]
    const names = new Set<string>()
    for (const tool of tools) {
      if (names.has(tool.spec.name)) {
        throw new Error(`Duplicate agent tool name: ${tool.spec.name}`)
      }
      names.add(tool.spec.name)
    }
    return tools
  })
  const hasTools = computed(() => activeTools.value.length > 0)

  function createRegistry(): ToolRegistry {
    return new ToolRegistry(activeTools.value)
  }

  function getInteractiveComponent(toolName: string): string | undefined {
    return interactiveComponentByTool[toolName]
  }

  return { activeTools, hasTools, createRegistry, getInteractiveComponent }
}
