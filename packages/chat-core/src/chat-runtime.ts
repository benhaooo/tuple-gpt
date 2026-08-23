import {
  appendMessageToTurn,
  cancelOpenToolCalls,
  createConversation,
  deleteConversation as deleteConversationFromList,
  deleteTurn as deleteTurnFromList,
  flattenConversationMessages,
  getActiveConversation,
  renameConversation as renameConversationInList,
  updateMessageContent,
  updateMessageStatus,
  updateToolCallResult,
  updateToolCallResolution,
  updateToolCallState,
  updateToolCallInteraction,
  updateToolCallStatus,
  updateTurnStatus,
  upsertConversation,
} from './conversation'
import {
  prepareRegenerateTurn,
  prepareResendTurn,
  prepareSaveUserMessage,
  prepareSendMessage,
} from './flow'
import { streamAssistantReply, type ChatRuntimeEvent } from './reply-stream'
import type {
  AgentResource,
  AgentRunConfig,
  Conversation,
  MessageAttachment,
  ModelSelection,
} from './types'
import {
  ToolRegistry,
  defineTool,
  type ToolBinding,
  type ToolError,
  type ToolOutput,
  type ToolResolution,
} from '@tuple-gpt/ai-core'
import {
  cloneStorageSnapshot,
  normalizeStorageSnapshot,
  type ChatSnapshot,
  type ChatSnapshotListener,
  type ChatStorage,
  type ChatStorageSnapshot,
  type ModelCapabilitiesResolver,
  type ProviderResolver,
  type ToolRegistryResolver,
  type PromptProvider,
} from './ports'

export interface ChatRuntimeOptions {
  storage: ChatStorage
  providerResolver: ProviderResolver
  toolRegistry: ToolRegistryResolver
  modelCapabilitiesResolver?: ModelCapabilitiesResolver
  promptProvider: PromptProvider
}

export interface SendMessageInput {
  content: string
  modelSelection: ModelSelection
  maxSteps?: number
  attachments?: MessageAttachment[]
  resources?: AgentResource[]
}

export type InteractionResolutionInput =
  | { type: 'approve' }
  | { type: 'deny'; error?: ToolError }
  | { type: 'output'; output: ToolOutput }

export interface ChatRuntime {
  hydrate(): Promise<void>
  destroy(): void
  getSnapshot(): ChatSnapshot
  subscribe(listener: ChatSnapshotListener): () => void
  sendMessage(input: SendMessageInput): Promise<void>
  stopStreaming(turnId?: string): void
  resolveInteraction(
    turnId: string,
    interactionId: string,
    resolution: InteractionResolutionInput,
  ): Promise<void>
  newConversation(): Promise<Conversation | null>
  setActiveConversation(id: string): Promise<void>
  deleteConversation(id: string): Promise<void>
  renameConversation(id: string, title: string): Promise<void>
  deleteTurn(turnId: string): Promise<void>
  saveUserMessage(turnId: string, content: string): Promise<void>
  resendTurn(turnId: string, content: string): Promise<void>
  regenerateTurn(turnId: string, options?: { modelSelection?: ModelSelection }): Promise<void>
  retryLastTurn(): Promise<void>
  clearAll(): Promise<void>
}

interface ChatRuntimeState extends ChatStorageSnapshot {
  isReady: boolean
  runningTurnIds: string[]
}

function toSnapshot(state: ChatRuntimeState): ChatSnapshot {
  const activeConversation = getActiveConversation(state.conversations, state.activeConversationId)
  const runningTurnIds = [...state.runningTurnIds]

  return {
    conversations: state.conversations,
    activeConversationId: state.activeConversationId,
    activeConversation,
    turns: activeConversation?.turns ?? [],
    isReady: state.isReady,
    runningTurnIds,
    isStreaming: runningTurnIds.some(turnId =>
      activeConversation?.turns.some(turn => turn.id === turnId),
    ),
  }
}

function toStorageSnapshot(state: ChatRuntimeState): ChatStorageSnapshot {
  return {
    conversations: state.conversations,
    activeConversationId: state.activeConversationId,
  }
}

export function createChatRuntime(options: ChatRuntimeOptions): ChatRuntime {
  const { storage, providerResolver, toolRegistry } = options
  const listeners = new Set<ChatSnapshotListener>()
  let state: ChatRuntimeState = {
    conversations: [],
    activeConversationId: null,
    isReady: false,
    runningTurnIds: [],
  }
  let hydratePromise: Promise<void> | null = null
  let unsubscribeStorage: (() => void) | null = null
  let persistPromise = Promise.resolve()
  const abortControllers = new Map<string, AbortController>()

  function emit() {
    const snapshot = toSnapshot(state)
    for (const listener of listeners) {
      listener(snapshot)
    }
  }

  async function persist() {
    const snapshot = cloneStorageSnapshot(toStorageSnapshot(state))
    const nextPersist = persistPromise.then(() => storage.save(snapshot))
    persistPromise = nextPersist.catch(() => undefined)
    await nextPersist
  }

  async function setState(nextState: ChatRuntimeState, persistState = true) {
    state = nextState
    emit()
    if (persistState) {
      await persist()
    }
  }

  async function patchStorageSnapshot(snapshot: ChatStorageSnapshot, persistState = false) {
    const normalized = normalizeStorageSnapshot(snapshot)
    await setState(
      {
        ...state,
        conversations: normalized.conversations,
        activeConversationId: normalized.activeConversationId,
      },
      persistState,
    )
  }

  async function hydrate(): Promise<void> {
    if (hydratePromise) return hydratePromise

    hydratePromise = (async () => {
      try {
        const persisted = normalizeStorageSnapshot(await storage.load())
        const interruptedAt = new Date().toISOString()
        const conversations = persisted.conversations.map(conversation => ({
          ...conversation,
          turns: conversation.turns.map(turn =>
            turn.status === 'running'
              ? {
                  ...turn,
                  status: 'interrupted' as const,
                  endedAt: interruptedAt,
                  error: 'The previous agent run was interrupted before it completed.',
                }
              : turn,
          ),
        }))
        state = {
          ...state,
          conversations,
          activeConversationId: persisted.activeConversationId,
          isReady: true,
        }
        emit()

        unsubscribeStorage =
          storage.subscribe?.(snapshot => {
            if (state.runningTurnIds.length > 0) return
            patchStorageSnapshot(snapshot, false)
          }) ?? null
      } catch {
        state = {
          ...state,
          isReady: true,
        }
        emit()
      }
    })()

    return hydratePromise
  }

  async function ensureReady() {
    if (!state.isReady) {
      await hydrate()
    }
  }

  async function createRunConfig(
    selection: ModelSelection,
    resources: AgentResource[],
    maxSteps = 10,
  ): Promise<AgentRunConfig> {
    const provider = await providerResolver(selection.providerId)
    if (!provider) throw new Error(`Provider "${selection.providerId}" is unavailable`)
    const modelCapabilities = options.modelCapabilitiesResolver
      ? await options.modelCapabilitiesResolver(selection.providerId, selection.model)
      : { inputModalities: ['text'] as const }
    const prompt = await options.promptProvider()
    return {
      providerId: selection.providerId,
      model: selection.model,
      modelCapabilities: {
        inputModalities: [...modelCapabilities.inputModalities],
      },
      maxSteps,
      tools: (await toolRegistry()).snapshot(),
      resources: structuredClone(resources),
      promptVersion: prompt?.version ?? 'default-v1',
    }
  }

  async function resolveToolsForRun(runConfig: AgentRunConfig): Promise<ToolRegistry> {
    const activeRegistry = await toolRegistry()
    const bindings: ToolBinding[] = runConfig.tools.map(snapshot => {
      const active = activeRegistry.getByBindingId(snapshot.bindingId)
      const matching =
        active && active.providerId === snapshot.providerId && active.version === snapshot.version
          ? active
          : undefined

      // The executor and the schema must come from the same place. A
      // Zod-authored tool validates against Zod, so replaying it against the
      // snapshot's JSON Schema projection would hand `execute` a value its
      // static type does not describe. Same providerId and version means the
      // same schema by contract, so the live Zod schema is recovered alongside
      // the executor. The snapshot's JSON Schema is the fallback for a tool that
      // is genuinely gone, and for MCP tools, which have no Zod schema at all.
      //
      // The cast only claims "JSON Schema" at the type level to keep the erased
      // executor assignable; `defineTool` still detects a Zod schema at runtime
      // and builds the lazy projection and Zod validator from it.
      const inputSchema = (matching?.zodSchema ?? snapshot.spec.inputSchema) as Record<
        string,
        unknown
      >

      return defineTool({
        bindingId: snapshot.bindingId,
        providerId: snapshot.providerId,
        version: snapshot.version,
        effect: snapshot.effect,
        parallelSafe: snapshot.parallelSafe,
        name: snapshot.spec.name,
        description: snapshot.spec.description,
        inputSchema,
        execute:
          matching?.execute ??
          (async () => ({
            type: 'failed',
            error: {
              code: 'TOOL_UNAVAILABLE',
              message: `Tool binding "${snapshot.bindingId}" is unavailable`,
              retryable: true,
            },
          })),
      })
    })
    return new ToolRegistry(bindings)
  }

  function isTurnRunning(turnId: string | null | undefined) {
    return !!turnId && state.runningTurnIds.includes(turnId)
  }

  function isConversationRunning(conversation: Conversation | null | undefined) {
    return !!conversation?.turns.some(turn => isTurnRunning(turn.id))
  }

  function addRunningTurn(turnId: string): ChatRuntimeState {
    if (isTurnRunning(turnId)) return state
    return {
      ...state,
      runningTurnIds: [...state.runningTurnIds, turnId],
    }
  }

  function removeRunningTurn(turnId: string): ChatRuntimeState {
    return {
      ...state,
      runningTurnIds: state.runningTurnIds.filter(id => id !== turnId),
    }
  }

  function getActiveConversationTurn(turnId: string) {
    const conversation = getActiveConversation(state.conversations, state.activeConversationId)
    if (!conversation) return null

    const index = conversation.turns.findIndex(turn => turn.id === turnId)
    if (index === -1) return null

    return {
      conversation,
      index,
      turn: conversation.turns[index],
    }
  }

  function getDefaultStopTurnId() {
    const activeConversation = getActiveConversation(
      state.conversations,
      state.activeConversationId,
    )
    const activeRunningTurn = [...(activeConversation?.turns ?? [])]
      .reverse()
      .find(turn => isTurnRunning(turn.id))

    return activeRunningTurn?.id ?? state.runningTurnIds[0]
  }

  async function replaceConversation(conversation: Conversation) {
    await setState({
      ...state,
      conversations: upsertConversation(state.conversations, conversation),
      activeConversationId: conversation.id,
    })
  }

  function applyRuntimeEvent(event: ChatRuntimeEvent): ChatRuntimeState {
    switch (event.type) {
      case 'assistant_started':
        return {
          ...state,
          conversations: appendMessageToTurn(
            state.conversations,
            event.conversationId,
            event.turnId,
            event.message,
          ),
        }
      case 'assistant_delta':
        return {
          ...state,
          conversations: updateMessageContent(
            state.conversations,
            event.conversationId,
            event.turnId,
            event.messageId,
            event.content,
          ),
        }
      case 'assistant_done':
        return {
          ...state,
          conversations: updateMessageStatus(
            state.conversations,
            event.conversationId,
            event.turnId,
            event.messageId,
            'done',
          ),
        }
      case 'assistant_error':
        return {
          ...state,
          conversations: updateMessageStatus(
            state.conversations,
            event.conversationId,
            event.turnId,
            event.messageId,
            'error',
            event.error,
          ),
        }
      case 'tool_call_status':
        return {
          ...state,
          conversations: updateToolCallStatus(
            state.conversations,
            event.conversationId,
            event.turnId,
            event.toolCallId,
            event.status,
          ),
        }
      case 'tool_call_state':
        return {
          ...state,
          conversations: updateToolCallState(
            state.conversations,
            event.conversationId,
            event.turnId,
            event.toolCallId,
            event.state,
          ),
        }
      case 'tool_call_result':
        return {
          ...state,
          conversations: updateToolCallResult(
            state.conversations,
            event.conversationId,
            event.turnId,
            event.toolCallId,
            event.result,
            event.output,
            event.error,
            event.isError,
          ),
        }
      case 'tool_call_interaction':
        return {
          ...state,
          conversations: updateToolCallInteraction(
            state.conversations,
            event.conversationId,
            event.turnId,
            event.toolCallId,
            event.interaction,
          ),
        }
      case 'turn_paused':
        return {
          ...state,
          conversations: updateTurnStatus(
            state.conversations,
            event.conversationId,
            event.turnId,
            'waiting_for_interaction',
          ),
        }
      case 'turn_done':
        return {
          ...state,
          conversations: updateTurnStatus(
            state.conversations,
            event.conversationId,
            event.turnId,
            'completed',
          ),
        }
      case 'turn_error':
        return {
          ...state,
          conversations: updateTurnStatus(
            cancelOpenToolCalls(state.conversations, event.conversationId, event.turnId),
            event.conversationId,
            event.turnId,
            'failed',
            event.error,
          ),
        }
      case 'turn_aborted':
        return {
          ...state,
          conversations: updateTurnStatus(
            cancelOpenToolCalls(state.conversations, event.conversationId, event.turnId),
            event.conversationId,
            event.turnId,
            'cancelled',
          ),
        }
    }
  }

  async function runTurnReply(
    conversationId: string,
    turnId: string,
    history: SendMessageHistory,
    runConfig: AgentRunConfig,
    resolutions?: ToolResolution[],
  ) {
    if (isTurnRunning(turnId)) return

    const provider = await providerResolver(runConfig.providerId)
    if (!provider) {
      await setState({
        ...state,
        conversations: updateTurnStatus(
          state.conversations,
          conversationId,
          turnId,
          'failed',
          `Provider "${runConfig.providerId}" is unavailable`,
        ),
      })
      return
    }

    const abortController = new AbortController()
    abortControllers.set(turnId, abortController)
    await setState({
      ...addRunningTurn(turnId),
      conversations: updateTurnStatus(state.conversations, conversationId, turnId, 'running'),
    })

    try {
      const prompt = await options.promptProvider(runConfig.promptVersion)
      if (!prompt || prompt.version !== runConfig.promptVersion) {
        throw new Error(`System prompt version "${runConfig.promptVersion}" is unavailable`)
      }
      for await (const event of streamAssistantReply({
        conversationId,
        turnId,
        history: history.messages,
        provider,
        model: runConfig.model,
        tools: await resolveToolsForRun(runConfig),
        resolutions,
        maxTurns: runConfig.maxSteps,
        systemPrompt: prompt.text,
        modelCapabilities: runConfig.modelCapabilities,
        signal: abortController.signal,
      })) {
        await setState(applyRuntimeEvent(event))
      }
    } finally {
      abortControllers.delete(turnId)
      await setState(removeRunningTurn(turnId), false)
    }
  }

  return {
    async hydrate() {
      await hydrate()
    },

    destroy() {
      for (const abortController of abortControllers.values()) {
        abortController.abort()
      }
      abortControllers.clear()
      unsubscribeStorage?.()
      unsubscribeStorage = null
      listeners.clear()
    },

    getSnapshot() {
      return toSnapshot(state)
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    async sendMessage(input) {
      await ensureReady()
      const activeConversation = getActiveConversation(
        state.conversations,
        state.activeConversationId,
      )
      if (isConversationRunning(activeConversation)) return

      const attachments = input.attachments ?? []
      const resources = input.resources ?? []
      const runConfig = await createRunConfig(input.modelSelection, resources, input.maxSteps)
      const prepared = prepareSendMessage({
        activeConversation,
        runConfig,
        content: input.content,
        attachments: attachments.length > 0 ? attachments : undefined,
        resources: resources.length > 0 ? resources : undefined,
      })

      await replaceConversation(prepared.conversation)
      await runTurnReply(
        prepared.conversation.id,
        prepared.turn.id,
        { messages: prepared.requestHistory },
        runConfig,
      )
    },

    stopStreaming(turnId) {
      const targetTurnId = turnId ?? getDefaultStopTurnId()
      if (targetTurnId) {
        abortControllers.get(targetTurnId)?.abort()
      }
    },

    async newConversation() {
      await ensureReady()
      const conversation = createConversation()
      await replaceConversation(conversation)
      return conversation
    },

    async setActiveConversation(id) {
      await ensureReady()
      if (!state.conversations.some(conversation => conversation.id === id)) return
      await setState({ ...state, activeConversationId: id })
    },

    async deleteConversation(id) {
      await ensureReady()
      const conversation = state.conversations.find(item => item.id === id)
      for (const turn of conversation?.turns ?? []) {
        abortControllers.get(turn.id)?.abort()
        abortControllers.delete(turn.id)
      }

      const result = deleteConversationFromList(state.conversations, state.activeConversationId, id)
      await setState({
        ...state,
        conversations: result.conversations,
        activeConversationId: result.activeConversationId,
        runningTurnIds: state.runningTurnIds.filter(
          turnId => !conversation?.turns.some(turn => turn.id === turnId),
        ),
      })
    },

    async renameConversation(id, title) {
      await ensureReady()
      await setState({
        ...state,
        conversations: renameConversationInList(state.conversations, id, title),
      })
    },

    async deleteTurn(turnId) {
      await ensureReady()
      const conversationId = state.activeConversationId
      if (!conversationId) return

      abortControllers.get(turnId)?.abort()
      abortControllers.delete(turnId)

      await setState({
        ...state,
        conversations: deleteTurnFromList(state.conversations, conversationId, turnId),
        runningTurnIds: state.runningTurnIds.filter(id => id !== turnId),
      })
    },

    async saveUserMessage(turnId, content) {
      await ensureReady()
      const target = getActiveConversationTurn(turnId)
      if (!target || isTurnRunning(turnId)) return

      const conversation = prepareSaveUserMessage(target.conversation, turnId, content)
      if (conversation) {
        await replaceConversation(conversation)
      }
    },

    async resendTurn(turnId, content) {
      await ensureReady()
      const target = getActiveConversationTurn(turnId)
      if (!target || isTurnRunning(turnId)) return

      const prepared = prepareResendTurn(target.conversation, turnId, content)
      if (!prepared) return

      await replaceConversation(prepared.conversation)
      await runTurnReply(
        prepared.conversation.id,
        prepared.turn.id,
        { messages: prepared.requestHistory },
        prepared.turn.runConfig,
      )
    },

    async regenerateTurn(turnId, regenerateOptions) {
      await ensureReady()
      const target = getActiveConversationTurn(turnId)
      if (!target || isTurnRunning(turnId)) return

      const prepared = prepareRegenerateTurn(target.conversation, turnId)
      if (!prepared) return

      if (regenerateOptions?.modelSelection) {
        const nextRunConfig = await createRunConfig(
          regenerateOptions.modelSelection,
          prepared.turn.runConfig.resources,
          prepared.turn.runConfig.maxSteps,
        )
        prepared.turn.runConfig = nextRunConfig
        prepared.turn.providerId = nextRunConfig.providerId
        prepared.turn.model = nextRunConfig.model
      }

      await replaceConversation(prepared.conversation)
      await runTurnReply(
        prepared.conversation.id,
        prepared.turn.id,
        { messages: prepared.requestHistory },
        prepared.turn.runConfig,
      )
    },

    async retryLastTurn() {
      await ensureReady()
      const conversation = getActiveConversation(state.conversations, state.activeConversationId)
      if (!conversation || isConversationRunning(conversation)) return

      const lastTurn = conversation.turns[conversation.turns.length - 1]
      if (!lastTurn) return

      const prepared = prepareRegenerateTurn(conversation, lastTurn.id)
      if (!prepared) return

      await replaceConversation(prepared.conversation)
      await runTurnReply(
        prepared.conversation.id,
        prepared.turn.id,
        { messages: prepared.requestHistory },
        prepared.turn.runConfig,
      )
    },

    async clearAll() {
      await ensureReady()
      for (const abortController of abortControllers.values()) {
        abortController.abort()
      }
      abortControllers.clear()

      await setState({
        ...state,
        conversations: [],
        activeConversationId: null,
        runningTurnIds: [],
      })
    },

    async resolveInteraction(turnId, interactionId, resolutionInput) {
      await ensureReady()
      const target = getActiveConversationTurn(turnId)
      if (!target) return
      if (isTurnRunning(turnId)) return

      const pending = findToolCallByInteraction(target.turn, interactionId)
      if (!pending || pending.status !== 'awaiting') return

      const resolution: ToolResolution = {
        toolCallId: pending.toolCall.id,
        interactionId,
        ...resolutionInput,
      }
      const submittedAt = new Date().toISOString()
      const updatedConversation: Conversation = {
        ...target.conversation,
        updatedAt: submittedAt,
        turns: target.conversation.turns.map(turn =>
          turn.id === turnId
            ? {
                ...turn,
                interactionResolutions: [
                  ...turn.interactionResolutions.filter(
                    item => item.interactionId !== interactionId,
                  ),
                  {
                    interactionId,
                    toolCallId: pending.toolCall.id,
                    resolution,
                    submittedAt,
                  },
                ],
              }
            : turn,
        ),
      }
      const conversationsWithResolution = updateToolCallResolution(
        [updatedConversation],
        updatedConversation.id,
        turnId,
        pending.toolCall.id,
        resolution,
        { timestamp: submittedAt },
      )
      await replaceConversation(conversationsWithResolution[0] ?? updatedConversation)

      const refreshed = getActiveConversationTurn(turnId)
      if (!refreshed) return
      const awaiting = listAwaitingToolCalls(refreshed.turn)
      const resolvedIds = new Set(
        refreshed.turn.interactionResolutions.map(item => item.interactionId),
      )
      if (
        awaiting.some(
          part =>
            !part.interaction?.interactionId || !resolvedIds.has(part.interaction.interactionId),
        )
      ) {
        return
      }

      const resolutions = awaiting.flatMap(part => {
        const item = refreshed.turn.interactionResolutions.find(
          candidate => candidate.interactionId === part.interaction?.interactionId,
        )
        return item ? [item.resolution] : []
      })
      await runTurnReply(
        refreshed.conversation.id,
        turnId,
        { messages: flattenConversationMessages(refreshed.conversation) },
        refreshed.turn.runConfig,
        resolutions,
      )
    },
  }
}

function listAwaitingToolCalls(turn: Conversation['turns'][number]) {
  const calls = [] as Array<
    Extract<
      Conversation['turns'][number]['messages'][number]['content'][number],
      { type: 'tool_call' }
    >
  >
  for (const message of turn.messages) {
    if (message.role !== 'assistant') continue
    for (const part of message.content) {
      if (part.type === 'tool_call' && part.status === 'awaiting') calls.push(part)
    }
  }
  return calls
}

function findToolCallByInteraction(turn: Conversation['turns'][number], interactionId: string) {
  return listAwaitingToolCalls(turn).find(part => part.interaction?.interactionId === interactionId)
}

interface SendMessageHistory {
  messages: Parameters<typeof streamAssistantReply>[0]['history']
}
