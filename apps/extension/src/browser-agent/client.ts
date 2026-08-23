import {
  BackgroundRpcResponseSchema,
  BrowserCoreError,
  BrowserRpcChannel,
  createRpcRequest,
  validateSchema,
  type BrowserArtifactReadOutput,
} from './core'
import { BrowserAgentError } from './errors'
// Type-only: erased at build time, so no background code reaches the sidepanel bundle.
import type { ApiContext, BackgroundApi } from './background/api'

interface PendingCall {
  resolve(value: unknown): void
  reject(error: unknown): void
  timeoutId: ReturnType<typeof setTimeout>
  removeAbortListener?: () => void
}

/**
 * The sidepanel end of the port to the service worker.
 *
 * One wire method (`browser.api.call`) carries every call, so this class has no per-method
 * knowledge: it owns the port, the pending-request table, timeouts and abort forwarding, and
 * nothing else. Routing lives in the `backgroundApi()` proxy below.
 */
export class BrowserAgentClient {
  private port?: chrome.runtime.Port
  private readonly pending = new Map<string, PendingCall>()

  constructor(private readonly timeoutMs = 30_000) {}

  /**
   * Transport for the typed proxy. It carries a method name and its arguments verbatim, so adding
   * a method to `BackgroundApi` needs no change here.
   */
  callApi(path: string, args: unknown[], signal?: AbortSignal): Promise<unknown> {
    return this.call(path, args, signal)
  }

  /** Reads back a payload a capability stored out of band. Host-side, not exposed to tools. */
  readArtifact(artifactId: string, signal?: AbortSignal): Promise<BrowserArtifactReadOutput> {
    return this.call('readArtifact', [artifactId], signal) as Promise<BrowserArtifactReadOutput>
  }

  disconnect(): void {
    this.port?.disconnect()
    this.port = undefined
    this.rejectPending(
      new BrowserAgentError('ABORTED', 'Browser-agent connection was closed by the host'),
    )
  }

  private call<T>(path: string, args: unknown[], signal?: AbortSignal): Promise<T> {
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
        this.connect().postMessage(createRpcRequest('browser.api.call', { path, args }, requestId))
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
    if (!this.pending.has(response.requestId)) return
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

/**
 * 工具访问 background 的唯一通道。
 *
 * 模块级构造是安全的：构造函数只存 `timeoutMs`，port 要到第一次调用时才由
 * `connect()` 建。
 */
const client = new BrowserAgentClient()

/**
 * `BackgroundApi` with the server-injected `ApiContext` stripped from every signature, so callers
 * pass only the real arguments and always get a promise back.
 */
type Remote<T> = {
  [K in keyof T]: T[K] extends (ctx: ApiContext, ...args: infer A) => infer R
    ? (...args: A) => Promise<Awaited<R>>
    : never
}

/**
 * The typed proxy: a property access becomes a method name on the wire.
 *
 * This is the whole routing layer. There is no capability enum, no request/response schema pair and
 * no dispatch switch, because the method name *is* the route — adding a method to `BackgroundApi`
 * makes it callable from here with no other edit.
 *
 * `BackgroundApi` is imported as a type only, so nothing from the background realm reaches the
 * sidepanel bundle.
 */
export function backgroundApi(signal?: AbortSignal): Remote<BackgroundApi> {
  return new Proxy({} as Remote<BackgroundApi>, {
    get(_target, path) {
      if (typeof path !== 'string') return undefined
      return (...args: unknown[]) => client.callApi(path, args, signal)
    },
  })
}
