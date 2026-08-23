export type {
  Assistant,
  AttachmentCategory,
  AgentResource,
  AgentRunConfig,
  ChatMessage,
  ChatTurn,
  Conversation,
  MessageContent,
  MessageAttachment,
  MessageRole,
  MessageStatus,
  JsonPrimitive,
  JsonValue,
  ModelSelection,
  ModelCapabilities,
  PersistedInteractionResolution,
  Provider,
  ProviderPreset,
  TurnStatus,
} from './types'

export {
  addTurn,
  appendMessageToTurn,
  cancelOpenToolCalls,
  createMessage,
  createConversation,
  createTurn,
  deleteConversation,
  deleteTurn,
  flattenConversationMessages,
  flattenTurnMessages,
  getActiveConversation,
  renameConversation,
  replaceTurn,
  resolveTimestamp,
  truncateConversationAfterTurn,
  updateMessageContent,
  updateMessageStatus,
  updateToolCallResult,
  updateToolCallResolution,
  updateToolCallState,
  updateToolCallInteraction,
  updateToolCallStatus,
  updateTurnStatus,
  upsertConversation,
  type CreateConversationInput,
  type CreateTurnInput,
  type IdTimeOptions,
  type MessageInput,
  type ConversationListResult,
} from './conversation'

export {
  appendNativeToolToContent,
  appendReasoningToContent,
  appendTextToContent,
  applyCitationsToLastText,
  cloneContent,
  cloneContentPart,
  createTextContent,
  getContentText,
  getMessageText,
  updateNativeToolInContent,
} from './content'

export {
  buildRequestMessages,
  formatResourcesAsContext,
  formatTextAttachmentsAsContext,
  getBinaryAttachments,
  toMessages,
  toProviderConfig,
  type ChatRequestMessage,
} from './request'

export {
  canPersistEditedMessage,
  getTurnUserText,
  normalizeContent,
  prepareRegenerateTurn,
  prepareResendTurn,
  prepareSaveUserMessage,
  prepareSendMessage,
  replaceConversation,
  truncateAfterTurn,
  type PrepareTurnResult,
  type PrepareSendMessageInput,
  type PrepareSendMessageResult,
} from './flow'

export {
  streamAssistantReply,
  type ChatRuntimeEvent,
  type StreamAssistantReplyInput,
} from './reply-stream'

export { getErrorMessage } from './utils/error'

export { getAvatarInitial, generateAvatarColor, getAvatarForegroundColor } from './utils/avatar'

export {
  cloneConversation,
  cloneMessage,
  cloneStorageSnapshot,
  cloneTurn,
  normalizeStorageSnapshot,
  type ProviderResolver,
  type ToolRegistryResolver,
  type ModelCapabilitiesResolver,
  type PromptProvider,
  type ChatSnapshot,
  type ChatSnapshotListener,
  type ChatStorage,
  type ChatStorageSnapshot,
} from './ports'

export {
  createChatRuntime,
  type ChatRuntime,
  type ChatRuntimeOptions,
  type InteractionResolutionInput,
  type SendMessageInput,
} from './chat-runtime'

export { PROVIDER_PRESETS, getPresetById } from './config/provider-presets'

export {
  fetchModels,
  validateApiKey,
  type FetchModelsOptions,
  type FetchModelsResult,
} from './services/fetch-models'

export {
  McpClient,
  type McpConnectionStatus,
  type McpServerConfig,
  type McpServerState,
  type McpToolDefinition,
} from './services/mcp-client'

export { builtinTools, builtinToolProvider, askUserTool, currentTimeTool } from './builtin-tools'

export { assertUniqueMcpToolNames, createMcpToolProvider } from './mcp-tool'
