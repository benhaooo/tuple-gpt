import type { ToolSpec } from '../../types'
import type { PipelineStep } from '../pipeline'

/**
 * Injects tool definitions into the pipeline output.
 * Replaces any existing tools.
 */
export function injectTools(tools: ToolSpec[]): PipelineStep {
  return input => ({ ...input, tools })
}
