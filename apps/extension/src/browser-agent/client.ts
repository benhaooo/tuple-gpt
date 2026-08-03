import {
  BackgroundRpcResponseSchema,
  BrowserCoreError,
  BrowserRpcChannel,
  createRpcRequest,
  validateSchema,
  type BrowserListTabsInput,
  type BrowserListTabsOutput,
  type BrowserArtifactReadOutput,
  type BrokerInvokeRequest,
  type BrokerInvokeResponse,
  type PageDescribeOutput,
} from '@tuple-gpt/browser-core'
import { BrowserAgentError } from './errors'
import type { BrowserAgentGateway, BrowserArtifactClient } from './types'

type BackgroundMethod = 'browser.tabs.list' | 'browser.page.invoke' | 'browser.artifact.read'

interface PendingCall {
  method: BackgroundMethod
  resolve(value: unknown): void
  reject(error: unknown): void
  timeoutId: ReturnType<typeof setTimeout>
  removeAbortListener?: () => void
}

export class BrowserAgentClient implements BrowserAgentGateway, BrowserArtifactClient {
  private port?: chrome.runtime.Port
  private readonly pending = new Map<string, PendingCall>()

  constructor(private readonly timeoutMs = 30_000) {}
  listTabs(input: BrowserListTabsInput = {}, signal?: AbortSignal): Promise<BrowserListTabsOutput> {
    return this.call('browser.tabs.list', input, signal)
  }
  invoke(request: BrokerInvokeRequest, signal?: AbortSignal): Promise<BrokerInvokeResponse> {
    return this.call('browser.page.invoke', request, signal)
  }
  readArtifact(artifactId: string, signal?: AbortSignal): Promise<BrowserArtifactReadOutput> {
    return this.call('browser.artifact.read', { artifactId }, signal)
  }
  async describePage(tabId: number, signal?: AbortSignal): Promise<PageDescribeOutput> {
    const response = await this.invoke(
      { tabId, capability: 'tab.describe', input: { includeCapabilities: true } },
      signal,
    )
    if (response.capability !== 'tab.describe' || !response.output.page)
      throw new BrowserAgentError('RUNTIME_UNAVAILABLE', 'Page runtime is unavailable')
    return {
      runtimeVersion: 1,
      page: response.output.page,
      capabilities: response.output.capabilities
        .filter(item => item.available)
        .map(item => ({ id: item.id as never, version: 1 })),
    }
  }
  disconnect(): void {
    this.port?.disconnect()
    this.port = undefined
    this.rejectPending(
      new BrowserAgentError('ABORTED', 'Browser-agent connection was closed by the host'),
    )
  }

  private call<T>(method: BackgroundMethod, payload: unknown, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) {
      return Promise.reject(new BrowserAgentError('ABORTED', 'Browser operation was cancelled'))
    }
    const requestId = crypto.randomUUID()
    return new Promise<T>((resolve, reject) => {
      const timeoutId = setTimeout(() => {
        this.cancelRemote(requestId)
        this.finishPending(
          requestId,
          new BrowserAgentError(
            'TIMEOUT',
            `Browser operation timed out after ${this.timeoutMs}ms`,
            {
              retryable: true,
            },
          ),
        )
      }, this.timeoutMs)
      const pending: PendingCall = {
        method,
        resolve: value => resolve(value as T),
        reject,
        timeoutId,
      }
      if (signal) {
        const onAbort = () => {
          this.cancelRemote(requestId)
          this.finishPending(
            requestId,
            new BrowserAgentError('ABORTED', 'Browser operation was cancelled'),
          )
        }
        signal.addEventListener('abort', onAbort, { once: true })
        pending.removeAbortListener = () => signal.removeEventListener('abort', onAbort)
      }
      this.pending.set(requestId, pending)
      try {
        this.connect().postMessage(createRpcRequest(method, payload, requestId))
      } catch (error) {
        this.finishPending(requestId, error)
      }
    })
  }

  private connect(): chrome.runtime.Port {
    if (this.port) return this.port
    const port = chrome.runtime.connect({ name: BrowserRpcChannel })
    port.onMessage.addListener(this.onMessage)
    port.onDisconnect.addListener(this.onDisconnect)
    this.port = port
    return port
  }

  private readonly onMessage = (raw: unknown) => {
    const parsed = validateSchema(BackgroundRpcResponseSchema, raw)
    if (!parsed.success) return
    const response = parsed.value
    const pending = this.pending.get(response.requestId)
    if (!pending) return
    if (response.method !== pending.method) {
      this.finishPending(
        response.requestId,
        new BrowserAgentError('PROTOCOL_MISMATCH', 'Mismatched browser-agent response'),
      )
      return
    }
    this.finishPending(
      response.requestId,
      response.ok ? undefined : new BrowserCoreError(response.error),
      response.ok ? response.data : undefined,
    )
  }

  private readonly onDisconnect = () => {
    const message = chrome.runtime.lastError?.message ?? 'Browser-agent connection was interrupted'
    this.port = undefined
    this.rejectPending(new BrowserAgentError('RUNTIME_UNAVAILABLE', message, { retryable: true }))
  }

  private cancelRemote(targetRequestId: string): void {
    try {
      this.port?.postMessage(
        createRpcRequest('browser.cancel', { targetRequestId }, crypto.randomUUID()),
      )
    } catch {
      // Cancellation is best-effort: a dead port means the request is already gone.
    }
  }

  private finishPending(requestId: string, error?: unknown, value?: unknown): void {
    const pending = this.pending.get(requestId)
    if (!pending) return
    this.pending.delete(requestId)
    clearTimeout(pending.timeoutId)
    pending.removeAbortListener?.()
    if (error) pending.reject(error)
    else pending.resolve(value)
  }

  private rejectPending(error: unknown): void {
    for (const requestId of [...this.pending.keys()]) this.finishPending(requestId, error)
  }
}
