import type { JsonObject, ToolCallContentPart } from '../../types'

export function getToolCallInput(part: ToolCallContentPart): JsonObject {
  if (part.parsedInput !== undefined) return part.parsedInput
  try {
    const parsed: unknown = JSON.parse(part.toolCall.arguments || '{}')
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as JsonObject)
      : {}
  } catch {
    // Failed historical calls still need a serializable provider representation.
    return {}
  }
}
