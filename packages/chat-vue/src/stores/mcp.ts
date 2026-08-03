import { defineStore } from 'pinia'
import { ref, computed, reactive, watch } from 'vue'
import { v4 as uuidv4, v5 as uuidv5 } from 'uuid'
import { defineTool, ToolRegistry, type ToolBinding } from '@tuple-gpt/ai-core'
import {
  McpClient,
  type McpServerConfig,
  type McpServerState,
  type McpConnectionStatus,
  type McpToolDefinition,
} from '@tuple-gpt/chat-core'

function createMcpToolBindings(
  serverId: string,
  state: McpServerState,
  client: McpClient,
  definitions: McpToolDefinition[] = state.tools,
): ToolBinding[] {
  const namespace = uuidv5(serverId, uuidv5.URL).replace(/-/g, '').slice(0, 10)
  return definitions.map(def =>
    defineTool({
      bindingId: `mcp:${uuidv5(
        JSON.stringify({
          serverId,
          name: def.name,
          inputSchema: canonicalizeJson(def.parameters),
        }),
        uuidv5.URL,
      )}`,
      providerId: `mcp:${serverId}`,
      version: 1,
      effect: 'external',
      parallelSafe: false,
      name: `mcp_${namespace}__${modelToolComponent(def.name)}`,
      description: `${def.description} MCP server: ${state.config.name}.`.slice(0, 4096),
      inputSchema: def.parameters,
      execute: async input => ({
        type: 'completed',
        output: {
          parts: [{ type: 'text', text: await client.callTool(def.name, input) }],
        },
      }),
    }),
  )
}

function modelToolComponent(name: string): string {
  const readable = name.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'tool'
  const suffix = uuidv5(name, uuidv5.URL).replace(/-/g, '').slice(0, 8)
  return `${readable.slice(0, 24)}_${suffix}`
}

function canonicalizeJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalizeJson)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, child]) => [key, canonicalizeJson(child)]),
  )
}

export const useMcpStore = defineStore(
  'mcp',
  () => {
    const servers = ref<McpServerConfig[]>([])
    const selectedServerId = ref<string | null>(null)

    const serverStates = reactive<Map<string, McpServerState>>(new Map())
    const clients = new Map<string, McpClient>()

    const selectedServer = computed(() => {
      if (!selectedServerId.value) return undefined
      return servers.value.find(s => s.id === selectedServerId.value)
    })

    const connectedServers = computed(() => {
      return servers.value.filter(s => {
        const state = serverStates.get(s.id)
        return state?.status === 'connected'
      })
    })

    const allTools = computed<ToolBinding[]>(() => {
      const tools: ToolBinding[] = []
      for (const [serverId, state] of serverStates.entries()) {
        if (state.status !== 'connected') continue
        const client = clients.get(serverId)
        if (!client) continue
        tools.push(...createMcpToolBindings(serverId, state, client))
      }
      return tools
    })

    function getServerState(serverId: string): McpServerState | undefined {
      return serverStates.get(serverId)
    }

    function setServerStatus(serverId: string, status: McpConnectionStatus, error?: string) {
      const state = serverStates.get(serverId)
      if (state) {
        state.status = status
        state.error = error
      }
    }

    function addServer(data: { name: string; url: string; headers?: Record<string, string> }) {
      const now = new Date().toISOString()
      const server: McpServerConfig = {
        id: uuidv4(),
        name: data.name,
        url: data.url,
        headers: data.headers,
        enabled: true,
        createdAt: now,
        updatedAt: now,
      }
      servers.value.push(server)
      serverStates.set(server.id, {
        config: server,
        status: 'disconnected',
        tools: [],
      })
      selectedServerId.value = server.id
      return server
    }

    function updateServer(
      id: string,
      data: Partial<Pick<McpServerConfig, 'name' | 'url' | 'headers' | 'enabled'>>,
    ) {
      const server = servers.value.find(s => s.id === id)
      if (!server) return
      Object.assign(server, data, { updatedAt: new Date().toISOString() })
      const state = serverStates.get(id)
      if (state) state.config = server
    }

    async function removeServer(id: string) {
      await disconnectServer(id)
      servers.value = servers.value.filter(s => s.id !== id)
      serverStates.delete(id)
      clients.delete(id)
      if (selectedServerId.value === id) {
        selectedServerId.value = servers.value[0]?.id ?? null
      }
    }

    async function connectServer(id: string) {
      const server = servers.value.find(s => s.id === id)
      if (!server) return

      let state = serverStates.get(id)
      if (!state) {
        state = { config: server, status: 'disconnected', tools: [] }
        serverStates.set(id, state)
      }

      state.status = 'connecting'
      state.error = undefined

      const client = new McpClient(server.url, server.headers)
      clients.set(id, client)

      try {
        await client.connect()
        const tools = await client.listTools()
        new ToolRegistry(createMcpToolBindings(id, state, client, tools))
        state.status = 'connected'
        state.tools = tools
      } catch (e) {
        client.disconnect()
        state.status = 'error'
        state.error = e instanceof Error ? e.message : String(e)
        clients.delete(id)
      }
    }

    async function disconnectServer(id: string) {
      const client = clients.get(id)
      if (client) {
        client.disconnect()
        clients.delete(id)
      }
      const state = serverStates.get(id)
      if (state) {
        state.status = 'disconnected'
        state.tools = []
        state.error = undefined
      }
    }

    async function connectAllEnabled() {
      const enabled = servers.value.filter(s => s.enabled)
      await Promise.allSettled(enabled.map(s => connectServer(s.id)))
    }

    function selectServer(id: string | null) {
      selectedServerId.value = id
    }

    function initRuntimeStates() {
      for (const server of servers.value) {
        if (!serverStates.has(server.id)) {
          serverStates.set(server.id, {
            config: server,
            status: 'disconnected',
            tools: [],
          })
        }
      }
    }

    watch(
      servers,
      newServers => {
        for (const server of newServers) {
          if (!serverStates.has(server.id)) {
            serverStates.set(server.id, {
              config: server,
              status: 'disconnected',
              tools: [],
            })
          }
          const state = serverStates.get(server.id)!
          if (server.enabled && state.status === 'disconnected' && !clients.has(server.id)) {
            connectServer(server.id)
          }
        }
      },
      { deep: true },
    )

    return {
      servers,
      selectedServerId,
      serverStates,
      selectedServer,
      connectedServers,
      allTools,
      getServerState,
      setServerStatus,
      addServer,
      updateServer,
      removeServer,
      connectServer,
      disconnectServer,
      connectAllEnabled,
      selectServer,
      initRuntimeStates,
    }
  },
  { chromePersist: true },
)
