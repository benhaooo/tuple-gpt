/**
 * MCP tools, wrapped as `ToolBinding`s.
 *
 * This is the whole MCP-to-tool translation: identity derivation, the
 * model-facing name, the effect/parallelism policy, and the output shape. It
 * lives here rather than in the Vue store because none of it is UI work — a
 * background script or a CLI host must be able to build these without pulling in
 * Pinia.
 *
 * MCP is also the only remaining source of plain-JSON tool schemas. Everything
 * authored in this repo uses Zod, so `ToolRegistry` validates it directly; a
 * schema that arrives from a server is passed to the model as-is and its
 * arguments are not re-checked here. The server owns that schema and validates
 * the arguments it receives, so a second check against a second-hand copy would
 * only disagree with the owner.
 */

import { v5 as uuidv5 } from 'uuid'
import { defineTool, type ToolBinding, type ToolProvider } from '@tuple-gpt/ai-core'
import type { McpClient, McpToolDefinition } from '../services/mcp-client'

/**
 * Providers cap tool-name length. 64 is the budget the previous implementation
 * assumed; it is asserted in `modelToolName` rather than trusted, so a change to
 * the slices below fails loudly instead of producing a name a provider rejects.
 */
const MAX_TOOL_NAME_CHARACTERS = 64
const MAX_DESCRIPTION_CHARACTERS = 4096
const SERVER_NAMESPACE_CHARACTERS = 10
const TOOL_SUFFIX_CHARACTERS = 8
const MAX_READABLE_CHARACTERS = 24

export interface McpToolContext {
  serverId: string
  serverName: string
}

/**
 * The model-facing name.
 *
 * Three jobs, all load-bearing:
 * - Strip characters providers reject, since MCP tool names are unconstrained.
 * - Namespace by server, so two servers exposing `search` do not collide.
 * - Append a hash of the original name, so two tools that sanitize to the same
 *   string stay distinct.
 *
 * Worst case is `mcp_`(4) + namespace(10) + `__`(2) + readable(24) + `_`(1) +
 * suffix(8) = 49 characters, inside the 64-character budget. The slices are what
 * keep it there, so `MAX_TOOL_NAME_CHARACTERS` is asserted below rather than
 * trusted.
 */
function modelToolName(serverId: string, toolName: string): string {
  const namespace = uuidv5(serverId, uuidv5.URL)
    .replace(/-/g, '')
    .slice(0, SERVER_NAMESPACE_CHARACTERS)
  const readable = toolName.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'tool'
  const suffix = uuidv5(toolName, uuidv5.URL).replace(/-/g, '').slice(0, TOOL_SUFFIX_CHARACTERS)
  const name = `mcp_${namespace}__${readable.slice(0, MAX_READABLE_CHARACTERS)}_${suffix}`

  if (name.length > MAX_TOOL_NAME_CHARACTERS) {
    throw new Error(
      `MCP tool name "${name}" is ${name.length} characters, over the ${MAX_TOOL_NAME_CHARACTERS} limit`,
    )
  }
  return name
}

/**
 * Sorts object keys at every depth so the `bindingId` hash does not change when
 * a server serializes the same schema in a different key order.
 */
function canonicalizeJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalizeJson)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, child]) => [key, canonicalizeJson(child)]),
  )
}

/**
 * Derived from (serverId, name, schema), so it is stable across reconnects and
 * restarts, and changes when the schema does.
 *
 * `bindingId` is persisted inside `AgentRunConfig.tools` and is what replay
 * matches on, so this derivation must not change without invalidating saved
 * conversations. It is byte-for-byte the one the Vue store used before this
 * module existed.
 */
function mcpBindingId(serverId: string, definition: McpToolDefinition): string {
  return `mcp:${uuidv5(
    JSON.stringify({
      serverId,
      name: definition.name,
      inputSchema: canonicalizeJson(definition.parameters),
    }),
    uuidv5.URL,
  )}`
}

/**
 * Wraps one MCP tool definition.
 *
 * `effect: 'external'` and `parallelSafe: false` are deliberately pessimistic:
 * MCP gives us no way to know whether a tool writes, or whether two of its calls
 * may overlap, so the agent loop serializes them and treats them as
 * side-effecting.
 */
export function createMcpTool(
  definition: McpToolDefinition,
  client: McpClient,
  context: McpToolContext,
): ToolBinding {
  return defineTool({
    bindingId: mcpBindingId(context.serverId, definition),
    providerId: mcpProviderId(context.serverId),
    version: 1,
    effect: 'external',
    parallelSafe: false,
    name: modelToolName(context.serverId, definition.name),
    description: `${definition.description} MCP server: ${context.serverName}.`.slice(
      0,
      MAX_DESCRIPTION_CHARACTERS,
    ),
    inputSchema: definition.parameters,
    execute: async input => ({
      type: 'completed',
      output: { parts: [{ type: 'text', text: await client.callTool(definition.name, input) }] },
    }),
  })
}

/** The `providerId` every binding from one server declares. */
export function mcpProviderId(serverId: string): string {
  return `mcp:${serverId}`
}

/**
 * One provider per server.
 *
 * `createToolRegistryFromProviders` checks that each binding's `providerId`
 * matches its provider's `id`, which is worth having here: replay recovers a
 * live tool by `providerId` + `version`, so a binding that misdeclares its
 * origin silently degrades to the unavailable branch.
 *
 * `definitions` is passed in rather than fetched, because the caller owns the
 * connection lifecycle and already holds the tool list.
 */
export function createMcpToolProvider(
  serverId: string,
  client: McpClient,
  definitions: readonly McpToolDefinition[],
  serverName: string,
): ToolProvider {
  return {
    id: mcpProviderId(serverId),
    getTools: () =>
      definitions.map(definition => createMcpTool(definition, client, { serverId, serverName })),
  }
}

/**
 * Fails on a duplicate model-facing name within one server, naming the tool.
 *
 * `ToolRegistry` would catch this too, but only once every provider is being
 * assembled — by then the message cannot say which server is at fault, and the
 * failure takes down the whole registry rather than one connection. Calling this
 * at connect time keeps the blast radius to the server that misbehaved.
 */
export function assertUniqueMcpToolNames(
  serverId: string,
  definitions: readonly McpToolDefinition[],
): void {
  const seen = new Map<string, string>()
  for (const definition of definitions) {
    const name = modelToolName(serverId, definition.name)
    const previous = seen.get(name)
    if (previous !== undefined) {
      throw new Error(
        `MCP tools "${previous}" and "${definition.name}" both map to model tool name "${name}"`,
      )
    }
    seen.set(name, definition.name)
  }
}
