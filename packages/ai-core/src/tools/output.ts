import type { JsonValue, ToolOutput, ToolOutputPart, ToolTerminalOutcome } from '../types/tool'

/** 将字符串或 JSON 对象包装为 text part。 */
export function textBlock(value: string | JsonValue): ToolOutputPart {
  return { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }
}

/**
 * 将二进制图片包装为 image part。`data` 是 Base64，直接随工具结果发给模型；
 * `uri` 是可选的持久化引用（如 `artifact://<id>`），仅用于序列化占位和后续回查，
 * 不参与本次推理。
 */
export function imageBlock(data: string, mimeType: string, uri?: string): ToolOutputPart {
  return { type: 'image', mimeType, data, ...(uri ? { uri } : {}) }
}

export function serializeToolOutput(output: ToolOutput): string {
  if (output.parts.length === 0) return ''
  if (output.parts.length === 1) return serializeToolOutputPart(output.parts[0])
  return JSON.stringify(
    output.parts.map(part =>
      part.type === 'text'
        ? { type: 'text', text: part.text }
        : { type: 'image', mimeType: part.mimeType, uri: part.uri },
    ),
  )
}

export function serializeToolOutcome(outcome: ToolTerminalOutcome): string {
  return outcome.type === 'completed'
    ? serializeToolOutput(outcome.output)
    : JSON.stringify({ error: outcome.error })
}

function serializeToolOutputPart(part: ToolOutputPart): string {
  switch (part.type) {
    case 'text':
      return part.text
    case 'image':
      return JSON.stringify({ image: { mimeType: part.mimeType, uri: part.uri } })
  }
}
