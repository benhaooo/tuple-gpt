import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  FinishReason,
  ProviderType,
  StreamEventType,
  ToolRegistry,
  defineTool,
} from '@tuple-gpt/ai-core'
import { createChatRuntime, type ChatRuntime } from '../chat-runtime'
import { cloneStorageSnapshot, normalizeStorageSnapshot } from '../ports'
import type { ChatSnapshot, ChatStorage, ChatStorageSnapshot } from '../ports'
import type { AgentRunConfig, ChatTurn, Conversation, ModelSelection, Provider } from '#types'

const { chatMock } = vi.hoisted(() => ({ chatMock: vi.fn() }))

vi.mock('@tuple-gpt/ai-core', async importOriginal => {
  const actual = await importOriginal<typeof import('@tuple-gpt/ai-core')>()
  return { ...actual, chat: chatMock }
})

const timestamp = '2026-04-29T00:00:00.000Z'

const provider: Provider = {
  id: 'provider-1',
  name: 'OpenAI',
  baseUrl: 'https://api.openai.com',
  apiKey: 'key',
  format: ProviderType.OpenAI,
  models: ['gpt-4o'],
  createdAt: timestamp,
  updatedAt: timestamp,
}

const modelSelection: ModelSelection = {
  providerId: provider.id,
  model: 'gpt-4o',
}

const searchTool = defineTool({
  bindingId: 'builtin:search',
  providerId: 'builtin',
  version: 2,
  effect: 'read',
  parallelSafe: true,
  name: 'search',
  description: 'Search test data',
  inputSchema: {
    type: 'object',
    properties: { q: { type: 'string' } },
    required: ['q'],
    additionalProperties: false,
  },
  execute: async () => ({
    type: 'completed',
    output: { parts: [{ type: 'text', text: 'found' }] },
  }),
})

const toolRegistry = new ToolRegistry([searchTool])

function runConfig(overrides: Partial<AgentRunConfig> = {}): AgentRunConfig {
  return {
    providerId: provider.id,
    model: 'gpt-4o',
    modelCapabilities: { inputModalities: ['text'] },
    maxSteps: 10,
    tools: toolRegistry.snapshot(),
    resources: [],
    promptVersion: 'test-v1',
    ...overrides,
  }
}

function text(value: string) {
  return [{ type: 'text' as const, text: value }]
}

function turn(id: string, userId = `${id}-u`, assistantId = `${id}-a`): ChatTurn {
  return {
    id,
    status: 'completed',
    providerId: provider.id,
    model: 'gpt-4o',
    runConfig: runConfig(),
    interactionResolutions: [],
    startedAt: timestamp,
    endedAt: timestamp,
    messages: [
      {
        id: userId,
        role: 'user',
        content: text(`question ${id}`),
        status: 'done',
        createdAt: timestamp,
        updatedAt: timestamp,
      },
      {
        id: assistantId,
        role: 'assistant',
        content: text(`answer ${id}`),
        status: 'done',
        createdAt: timestamp,
        updatedAt: timestamp,
      },
    ],
  }
}

function waitingTurn(): ChatTurn {
  const base = turn('t-wait', 'u-wait', 'a-wait')
  return {
    ...base,
    status: 'waiting_for_interaction',
    endedAt: undefined,
    messages: [
      base.messages[0]!,
      {
        ...base.messages[1]!,
        content: [
          {
            type: 'tool_call',
            toolCall: {
              id: 'tc-wait',
              name: 'search',
              arguments: '{"q":"persisted"}',
              bindingId: searchTool.bindingId,
            },
            status: 'awaiting',
            bindingVersion: 2,
            parsedInput: { q: 'persisted' },
            attempt: 1,
            interaction: {
              interactionId: 'interaction-1',
              kind: 'approval',
              message: 'Approve search',
              payload: { query: 'persisted' },
            },
          },
        ],
      },
    ],
  }
}

function conversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: 'conv-1',
    title: 'Chat',
    createdAt: timestamp,
    updatedAt: timestamp,
    turns: [],
    ...overrides,
  }
}

async function loadRequiredSnapshot(storage: ChatStorage) {
  const snapshot = await storage.load()
  if (!snapshot) throw new Error('Expected storage snapshot')
  return snapshot
}

function createTestChatStorage(initial?: Partial<ChatStorageSnapshot>): ChatStorage {
  let snapshot = normalizeStorageSnapshot(initial)

  return {
    load() {
      return cloneStorageSnapshot(snapshot)
    },
    save(nextSnapshot) {
      snapshot = cloneStorageSnapshot(nextSnapshot)
    },
  }
}

function createTestRuntime(storage: ChatStorage, registry = toolRegistry): ChatRuntime {
  return createChatRuntime({
    storage,
    providerResolver: providerId => (providerId === provider.id ? provider : undefined),
    toolRegistry: () => registry,
    modelCapabilitiesResolver: () => ({ inputModalities: ['text', 'image'] }),
    promptProvider: version => ({
      version: version ?? 'test-v1',
      text: 'Test system prompt',
    }),
  })
}

function createAbortError() {
  const error = new Error('aborted')
  error.name = 'AbortError'
  return error
}

function waitForSnapshot(
  runtime: ChatRuntime,
  predicate: (snapshot: ChatSnapshot) => boolean,
): Promise<ChatSnapshot> {
  const currentSnapshot = runtime.getSnapshot()
  if (predicate(currentSnapshot)) {
    return Promise.resolve(currentSnapshot)
  }

  return new Promise(resolve => {
    const unsubscribe = runtime.subscribe(snapshot => {
      if (!predicate(snapshot)) return
      unsubscribe()
      resolve(snapshot)
    })
  })
}

describe('chat runtime', () => {
  afterEach(() => {
    chatMock.mockReset()
  })

  it('hydrates conversations from storage and exposes turns in the snapshot', async () => {
    const storage = createTestChatStorage({
      conversations: [conversation({ turns: [turn('t1', 'u1', 'a1')] })],
      activeConversationId: 'conv-1',
    })

    const runtime = createTestRuntime(storage)
    await runtime.hydrate()

    expect(runtime.getSnapshot()).toMatchObject({
      isReady: true,
      activeConversationId: 'conv-1',
      turns: [{ id: 't1' }],
    })
  })

  it('marks a persisted running turn interrupted without replacing its run snapshot', async () => {
    const persistedTurn = {
      ...turn('t-running', 'u-running', 'a-running'),
      status: 'running' as const,
      endedAt: undefined,
      runConfig: runConfig({
        maxSteps: 7,
        promptVersion: 'persisted-prompt-v3',
      }),
    }
    const storage = createTestChatStorage({
      conversations: [conversation({ turns: [persistedTurn] })],
      activeConversationId: 'conv-1',
    })

    const runtime = createTestRuntime(storage)
    await runtime.hydrate()

    expect(runtime.getSnapshot().turns[0]).toMatchObject({
      id: 't-running',
      status: 'interrupted',
      runConfig: {
        maxSteps: 7,
        promptVersion: 'persisted-prompt-v3',
        tools: [{ bindingId: 'builtin:search', version: 2 }],
      },
    })
  })

  it('resumes a persisted interaction with the original run snapshot and resolution', async () => {
    const storage = createTestChatStorage({
      conversations: [conversation({ turns: [waitingTurn()] })],
      activeConversationId: 'conv-1',
    })
    chatMock.mockImplementation(async function* () {
      yield {
        type: StreamEventType.ToolResult,
        toolCallId: 'tc-wait',
        result: 'found',
        output: { parts: [{ type: 'text', text: 'found' }] },
      }
      yield { type: StreamEventType.TextDelta, text: 'continued' }
      yield { type: StreamEventType.Finish, finishReason: FinishReason.Stop }
    })

    const runtime = createTestRuntime(storage)
    await runtime.hydrate()
    await runtime.resolveInteraction('t-wait', 'interaction-1', { type: 'approve' })

    const [, callConfig] = chatMock.mock.calls[0]!
    expect(callConfig).toMatchObject({
      resolutions: [
        {
          type: 'approve',
          toolCallId: 'tc-wait',
          interactionId: 'interaction-1',
        },
      ],
      maxTurns: 10,
    })
    expect(callConfig.tools.getByBindingId('builtin:search')).toMatchObject({
      version: 2,
      spec: { name: 'search' },
    })

    const resumed = runtime.getSnapshot().turns[0]
    expect(resumed).toMatchObject({
      status: 'completed',
      interactionResolutions: [
        {
          interactionId: 'interaction-1',
          toolCallId: 'tc-wait',
          resolution: { type: 'approve' },
        },
      ],
    })
    expect(resumed?.messages[1]?.content[0]).toMatchObject({
      type: 'tool_call',
      status: 'resolved',
      result: 'found',
      bindingVersion: 2,
      parsedInput: { q: 'persisted' },
      attempt: 1,
      resolution: {
        type: 'approve',
        toolCallId: 'tc-wait',
        interactionId: 'interaction-1',
      },
      output: { parts: [{ type: 'text', text: 'found' }] },
    })
  })

  it('restores snapshot schema while borrowing only the active executor', async () => {
    const changedTool = defineTool({
      ...searchTool,
      name: 'renamed_search',
      description: searchTool.spec.description,
      inputSchema: {
        type: 'object',
        properties: { q: { type: 'integer' } },
        required: ['q'],
        additionalProperties: false,
      },
      execute: searchTool.execute,
    })
    const storage = createTestChatStorage({
      conversations: [conversation({ turns: [waitingTurn()] })],
      activeConversationId: 'conv-1',
    })
    chatMock.mockImplementation(async function* () {
      yield { type: StreamEventType.Finish, finishReason: FinishReason.Stop }
    })

    const runtime = createTestRuntime(storage, new ToolRegistry([changedTool]))
    await runtime.hydrate()
    await runtime.resolveInteraction('t-wait', 'interaction-1', { type: 'approve' })

    const [, callConfig] = chatMock.mock.calls[0]!
    const restoredBinding = callConfig.tools.getByBindingId(searchTool.bindingId)
    expect(restoredBinding?.spec.name).toBe(searchTool.spec.name)
    expect(restoredBinding?.spec.inputSchema).toMatchObject({
      properties: { q: { type: 'string' } },
    })
    expect(restoredBinding?.execute).toBe(changedTool.execute)
  })

  it('does not borrow an executor from a different provider', async () => {
    const foreignTool = defineTool({
      ...searchTool,
      providerId: 'foreign-provider',
      name: searchTool.spec.name,
      description: searchTool.spec.description,
      inputSchema: searchTool.spec.inputSchema,
      execute: searchTool.execute,
    })
    const storage = createTestChatStorage({
      conversations: [conversation({ turns: [waitingTurn()] })],
      activeConversationId: 'conv-1',
    })
    chatMock.mockImplementation(async function* () {
      yield { type: StreamEventType.Finish, finishReason: FinishReason.Stop }
    })

    const runtime = createTestRuntime(storage, new ToolRegistry([foreignTool]))
    await runtime.hydrate()
    await runtime.resolveInteraction('t-wait', 'interaction-1', { type: 'approve' })

    const [, callConfig] = chatMock.mock.calls[0]!
    const restoredBinding = callConfig.tools.getByBindingId(searchTool.bindingId)
    expect(restoredBinding?.execute).not.toBe(foreignTool.execute)
    await expect(
      restoredBinding?.execute(
        { q: 'persisted' },
        {
          toolCallId: 'tc-wait',
          bindingId: searchTool.bindingId,
          signal: new AbortController().signal,
          attempt: 2,
        },
      ),
    ).resolves.toMatchObject({ type: 'failed', error: { code: 'TOOL_UNAVAILABLE' } })
  })

  it('sends a message, updates turn state, and persists the conversation', async () => {
    const storage = createTestChatStorage()
    chatMock.mockImplementation(async function* () {
      yield { type: StreamEventType.TextDelta, text: 'ok' }
      yield { type: StreamEventType.Finish, finishReason: FinishReason.Stop }
    })

    const runtime = createTestRuntime(storage)

    await runtime.hydrate()
    await runtime.sendMessage({
      content: 'summarize',
      modelSelection,
      resources: [
        {
          id: 'browser-tab:1',
          kind: 'browser.tab',
          title: 'Example',
          uri: 'https://example.com',
          metadata: { tabId: 1 },
          capturedAt: timestamp,
        },
      ],
    })

    const snapshot = runtime.getSnapshot()
    const createdTurn = snapshot.turns[0]
    expect(snapshot.isStreaming).toBe(false)
    expect(snapshot.conversations).toHaveLength(1)
    expect(createdTurn).toMatchObject({
      status: 'completed',
      providerId: provider.id,
      model: 'gpt-4o',
      runConfig: {
        providerId: provider.id,
        model: 'gpt-4o',
        modelCapabilities: { inputModalities: ['text', 'image'] },
        maxSteps: 10,
        tools: [{ bindingId: 'builtin:search', version: 2 }],
        resources: [{ id: 'browser-tab:1' }],
        promptVersion: 'test-v1',
      },
    })
    expect(createdTurn?.messages.map(message => message.role)).toEqual(['user', 'assistant'])
    expect(createdTurn?.messages[0]).toMatchObject({
      content: [{ type: 'text', text: 'summarize' }],
      resources: [{ id: 'browser-tab:1' }],
    })
    expect(createdTurn?.messages[1]).toMatchObject({
      content: [{ type: 'text', text: 'ok' }],
      status: 'done',
    })

    const persisted = await loadRequiredSnapshot(storage)
    expect(persisted.conversations[0]?.turns[0]?.messages.map(message => message.role)).toEqual([
      'user',
      'assistant',
    ])
  })

  it('persists complete tool invocation state, including parsed input and errors', async () => {
    const storage = createTestChatStorage()
    chatMock.mockImplementation(async function* () {
      yield { type: StreamEventType.ToolCallStart, toolCall: { id: 'tc1', name: 'search' } }
      yield { type: StreamEventType.ToolCallDelta, toolCallId: 'tc1', arguments: '{"q":"x"}' }
      yield { type: StreamEventType.ToolCallEnd, toolCallId: 'tc1' }
      yield { type: StreamEventType.Finish, finishReason: FinishReason.ToolCalls }
      yield {
        type: StreamEventType.ToolCallState,
        toolCallId: 'tc1',
        state: {
          type: 'tool_call',
          toolCall: {
            id: 'tc1',
            name: 'search',
            arguments: '{"q":"x"}',
            bindingId: 'builtin:search',
          },
          status: 'running',
          bindingVersion: 2,
          parsedInput: { q: 'x' },
          attempt: 1,
        },
      }
      yield {
        type: StreamEventType.ToolCallState,
        toolCallId: 'tc1',
        state: {
          type: 'tool_call',
          toolCall: {
            id: 'tc1',
            name: 'search',
            arguments: '{"q":"x"}',
            bindingId: 'builtin:search',
          },
          status: 'failed',
          bindingVersion: 2,
          parsedInput: { q: 'x' },
          attempt: 1,
          result: '{"error":{"code":"SEARCH_FAILED","message":"offline"}}',
          error: { code: 'SEARCH_FAILED', message: 'offline', retryable: true },
          isError: true,
        },
      }
      yield {
        type: StreamEventType.ToolResult,
        toolCallId: 'tc1',
        result: '{"error":{"code":"SEARCH_FAILED","message":"offline"}}',
        error: { code: 'SEARCH_FAILED', message: 'offline', retryable: true },
        isError: true,
      }
      yield { type: StreamEventType.TextDelta, text: 'done' }
      yield { type: StreamEventType.Finish, finishReason: FinishReason.Stop }
    })

    const runtime = createTestRuntime(storage)
    await runtime.hydrate()
    await runtime.sendMessage({
      content: 'search',
      modelSelection,
    })

    const turn = runtime.getSnapshot().turns[0]
    expect(turn?.messages.map(message => message.role)).toEqual(['user', 'assistant', 'assistant'])

    const toolCallPart = turn?.messages[1]?.content.find(p => p.type === 'tool_call')
    expect(toolCallPart).toMatchObject({
      type: 'tool_call',
      toolCall: { id: 'tc1', name: 'search', bindingId: 'builtin:search' },
      status: 'failed',
      bindingVersion: 2,
      parsedInput: { q: 'x' },
      attempt: 1,
      result: '{"error":{"code":"SEARCH_FAILED","message":"offline"}}',
      error: { code: 'SEARCH_FAILED', message: 'offline', retryable: true },
      isError: true,
    })
    const persisted = await loadRequiredSnapshot(storage)
    expect(persisted.conversations[0]?.turns[0]?.messages[1]?.content[0]).toMatchObject({
      bindingVersion: 2,
      parsedInput: { q: 'x' },
      attempt: 1,
      error: { code: 'SEARCH_FAILED' },
    })
  })

  it('regenerates a turn by replacing that turn and dropping following turns', async () => {
    const initialState: ChatStorageSnapshot = {
      activeConversationId: 'conv-1',
      conversations: [
        conversation({
          turns: [turn('t1', 'u1', 'a1'), turn('t2', 'u2', 'a2')],
        }),
      ],
    }
    const storage = createTestChatStorage(initialState)
    chatMock.mockImplementation(async function* () {
      yield { type: StreamEventType.TextDelta, text: 'new answer' }
      yield { type: StreamEventType.Finish, finishReason: FinishReason.Stop }
    })

    const runtime = createTestRuntime(storage)

    await runtime.hydrate()
    await runtime.regenerateTurn('t2')

    const turns = runtime.getSnapshot().turns
    expect(turns.map(item => item.id)).toEqual(['t1', 't2'])
    expect(turns[1]?.messages.map(message => message.role)).toEqual(['user', 'assistant'])
    expect(turns[1]?.messages[1]).toMatchObject({
      role: 'assistant',
      content: [{ type: 'text', text: 'new answer' }],
      status: 'done',
    })
  })

  it('scopes streaming state to the active conversation', async () => {
    const storage = createTestChatStorage({
      activeConversationId: 'conv-1',
      conversations: [
        conversation(),
        conversation({
          id: 'conv-2',
          title: 'Other chat',
        }),
      ],
    })
    chatMock.mockImplementation(async function* (_messages, config) {
      yield { type: StreamEventType.TextDelta, text: 'partial' }

      const signal = config.options?.signal
      if (!signal) throw new Error('Expected abort signal')
      if (signal.aborted) throw createAbortError()

      await new Promise<void>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(createAbortError()), { once: true })
      })
    })

    const runtime = createTestRuntime(storage)
    await runtime.hydrate()

    const sendPromise = runtime.sendMessage({
      content: 'keep going',
      modelSelection,
    })

    const streamingSnapshot = await waitForSnapshot(runtime, snapshot => snapshot.isStreaming)
    const runningTurnId = streamingSnapshot.runningTurnIds[0]
    expect(streamingSnapshot).toMatchObject({
      activeConversationId: 'conv-1',
      isStreaming: true,
    })

    await runtime.setActiveConversation('conv-2')

    expect(runtime.getSnapshot()).toMatchObject({
      activeConversationId: 'conv-2',
      isStreaming: false,
      runningTurnIds: [runningTurnId],
    })

    runtime.stopStreaming(runningTurnId)
    await sendPromise

    expect(runtime.getSnapshot().runningTurnIds).toEqual([])
  })

  it('stops the active turn stream by default and marks it aborted', async () => {
    const storage = createTestChatStorage()
    chatMock.mockImplementation(async function* (_messages, config) {
      yield { type: StreamEventType.TextDelta, text: 'partial' }

      const signal = config.options?.signal
      if (!signal) throw new Error('Expected abort signal')
      if (signal.aborted) throw createAbortError()

      await new Promise<void>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(createAbortError()), { once: true })
      })
    })

    const runtime = createTestRuntime(storage)
    await runtime.hydrate()

    const sendPromise = runtime.sendMessage({
      content: 'stop me',
      modelSelection,
    })

    await waitForSnapshot(runtime, snapshot => snapshot.isStreaming)
    runtime.stopStreaming()
    await sendPromise

    expect(runtime.getSnapshot()).toMatchObject({
      isStreaming: false,
      runningTurnIds: [],
      turns: [{ status: 'cancelled' }],
    })
  })
})
