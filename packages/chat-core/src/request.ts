import { ProviderType, type Message, type ProviderConfig } from '@tuple-gpt/ai-core'
import { cloneContent } from './content'
import type {
  AgentResource,
  ChatMessage,
  MessageAttachment,
  MessageContent,
  MessageRole,
  Provider,
} from './types'

export interface ChatRequestMessage {
  role: MessageRole
  content: MessageContent[]
  attachments?: MessageAttachment[]
  resources?: AgentResource[]
}

// Stored baseUrl values omit the version prefix; ai-core transports append only
// endpoint paths and expect the version prefix here.
const VERSION_PREFIX: Record<ProviderConfig['type'], string> = {
  [ProviderType.OpenAI]: '/v1',
  [ProviderType.OpenAIResponses]: '/v1',
  [ProviderType.Anthropic]: '/v1',
  [ProviderType.Gemini]: '/v1beta',
  [ProviderType.GeminiInteractions]: '/v1beta',
}

export function formatResourcesAsContext(resources: AgentResource[]): string {
  if (resources.length === 0) return ''

  const serialized = resources.map(resource => ({
    id: resource.id,
    kind: resource.kind,
    title: resource.title,
    uri: resource.uri,
    metadata: resource.metadata,
    capturedAt: resource.capturedAt,
  }))

  return [
    '',
    '',
    '<agent_resources trust="host_metadata_with_untrusted_labels">',
    JSON.stringify(serialized),
    '</agent_resources>',
    'Use the resource identifiers as hints. Read live resource content only through tools.',
  ].join('\n')
}

export function formatTextAttachmentsAsContext(attachments: MessageAttachment[]): string {
  const files = attachments
    .filter(attachment => attachment.category === 'text' && attachment.textContent)
    .map(attachment => ({ name: attachment.title, content: attachment.textContent }))
  if (files.length === 0) return ''
  return `\n\n<attached_files trust="user_file_content">\n${JSON.stringify(files)}\n</attached_files>`
}

export function buildRequestMessages(history: ChatMessage[]): ChatRequestMessage[] {
  return history.map(message => {
    const context =
      formatResourcesAsContext(message.resources ?? []) +
      formatTextAttachmentsAsContext(message.attachments ?? [])
    return {
      role: message.role,
      content: appendResourceContext(message.content, context),
      attachments: message.attachments,
      resources: message.resources,
    }
  })
}

export function getBinaryAttachments(attachments?: MessageAttachment[]): MessageAttachment[] {
  return (
    attachments?.filter(
      attachment =>
        (attachment.category === 'image' || attachment.category === 'pdf') && attachment.base64Data,
    ) ?? []
  )
}

export function toProviderConfig(provider: Provider, model: string): ProviderConfig {
  const type = toProviderType(provider)
  const base = provider.baseUrl.replace(/\/$/, '')
  const prefix = VERSION_PREFIX[type]
  return {
    type,
    apiKey: provider.apiKey,
    baseUrl: `${base}${prefix}`,
    model,
    webSearch: true,
    reasoning: true,
  }
}

function toProviderType(provider: Provider): ProviderConfig['type'] {
  if (provider.format === ProviderType.OpenAI && provider.useAgentApi) {
    return ProviderType.OpenAIResponses
  }
  if (provider.format === ProviderType.Gemini && provider.useAgentApi) {
    return ProviderType.GeminiInteractions
  }

  return provider.format
}

export function toMessages(messages: ChatRequestMessage[]): Message[] {
  return messages.map(message => {
    const binaryAttachments = getBinaryAttachments(message.attachments)
    const content = cloneContent(message.content)

    for (const attachment of binaryAttachments) {
      content.push({
        type: 'image',
        image: attachment.base64Data!,
        mimeType: attachment.mimeType,
      })
    }

    return {
      role: message.role as Message['role'],
      content,
    }
  })
}

function appendResourceContext(content: MessageContent[], context: string): MessageContent[] {
  const next = cloneContent(content)
  if (!context) return next

  const textIndex = next.findIndex(part => part.type === 'text')
  if (textIndex === -1) {
    return [{ type: 'text', text: context }, ...next]
  }

  return next.map((part, index) =>
    index === textIndex && part.type === 'text' ? { ...part, text: part.text + context } : part,
  )
}
