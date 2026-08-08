import type { ProviderConfig, RequestOptions, Message, StreamEvent, ToolResolution } from '../types'
import type { ToolCollection } from '../tools'
import { normalizeToolRegistry, toToolSpec } from '../tools'
import type { PipelineStep, ContextWindowOptions } from '../pipeline'
import { createTransport } from '../transport'
import { systemPrompt, contextWindow, injectTools } from '../pipeline'
import { runAgentLoop } from '../agent'

export interface ChatConfig {
  provider: ProviderConfig
  systemPrompt?: string
  contextWindow?: ContextWindowOptions
  tools?: ToolCollection
  resolutions?: ToolResolution[]
  options?: RequestOptions
  maxTurns?: number
  pipelineSteps?: PipelineStep[]
  modelCapabilities?: { inputModalities: string[] }
}

export async function* chat(messages: Message[], config: ChatConfig): AsyncIterable<StreamEvent> {
  yield* runAgentLoop({
    messages,
    transport: createTransport(config.provider.type),
    tools: config.tools,
    resolutions: config.resolutions,
    pipeline: buildPipelineSteps(config),
    provider: config.provider,
    options: config.options,
    maxTurns: config.maxTurns,
    modelCapabilities: config.modelCapabilities,
  })
}

function buildPipelineSteps(config: ChatConfig): PipelineStep[] {
  const steps: PipelineStep[] = []
  if (config.systemPrompt) steps.push(systemPrompt(config.systemPrompt))
  if (config.contextWindow) steps.push(contextWindow(config.contextWindow))
  if (config.tools) {
    const registry = normalizeToolRegistry(config.tools)
    steps.push(injectTools(registry.list().map(toToolSpec)))
  }
  if (config.pipelineSteps) steps.push(...config.pipelineSteps)
  return steps
}
