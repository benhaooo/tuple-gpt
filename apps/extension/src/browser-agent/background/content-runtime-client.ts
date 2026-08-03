import {
  ContentRpcResponseSchema,
  BrowserCoreError,
  createRpcRequest,
  validateSchema,
  type ContentRpcResponse,
  type PageDescribeOutput,
  type PageInvokeRequest,
  type PageInvokeResponse,
} from '@tuple-gpt/browser-core'
import { BrowserAgentError, withTimeout } from '../errors'

type ContentFrameInput = { frameId?: number }
type CursorInput = ContentFrameInput & { cursor?: string }

const FRAME_CURSOR_PREFIX = 'tuple-frame:'

export class ContentRuntimeClient {
  constructor(private readonly timeoutMs = 20_000) {}

  describe(tabId: number, signal?: AbortSignal): Promise<PageDescribeOutput> {
    return this.send(tabId, 'page.describe', {}, signal)
  }

  invoke(
    tabId: number,
    invocation: PageInvokeRequest,
    signal?: AbortSignal,
  ): Promise<PageInvokeResponse> {
    const input = { ...invocation.input } as CursorInput
    const routedCursor = input.cursor ? decodeFrameCursor(input.cursor) : undefined
    if (
      input.frameId !== undefined &&
      routedCursor !== undefined &&
      input.frameId !== routedCursor.frameId
    ) {
      throw new BrowserAgentError(
        'INVALID_ARGUMENT',
        'The cursor belongs to a different page frame',
      )
    }
    const frameId = input.frameId ?? routedCursor?.frameId ?? 0
    delete input.frameId
    if (routedCursor) input.cursor = routedCursor.cursor
    return this.send<PageInvokeResponse>(
      tabId,
      'page.invoke',
      { ...invocation, input } as PageInvokeRequest,
      signal,
      frameId,
    ).then(response => routeResponseCursor(response, frameId))
  }

  private async send<T>(
    tabId: number,
    method: 'page.describe' | 'page.invoke',
    payload: unknown,
    signal?: AbortSignal,
    frameId = 0,
  ): Promise<T> {
    const requestId = crypto.randomUUID()
    const request = createRpcRequest(method, payload, requestId)
    const cancel = () => this.cancel(tabId, frameId, requestId)
    const abortHandler = signal ? () => void cancel() : undefined
    if (abortHandler) signal?.addEventListener('abort', abortHandler, { once: true })
    let raw: unknown
    try {
      raw = await withTimeout(
        chrome.tabs.sendMessage(tabId, request, { frameId }),
        this.timeoutMs,
        signal,
      )
    } catch (error) {
      if (
        error instanceof BrowserCoreError &&
        (error.code === 'TIMEOUT' || error.code === 'ABORTED')
      ) {
        void cancel()
      }
      const message = error instanceof Error ? error.message : String(error)
      if (
        message.includes('No frame with id') ||
        message.includes('No frame with ID') ||
        message.includes('Frame with ID') ||
        message.includes('frame was removed')
      ) {
        throw new BrowserAgentError('PAGE_CHANGED', 'The target frame is no longer available', {
          retryable: true,
          cause: error,
        })
      }
      if (
        message.includes('Receiving end does not exist') ||
        message.includes('Could not establish connection')
      ) {
        throw new BrowserAgentError(
          'RUNTIME_UNAVAILABLE',
          'Page runtime is unavailable; reload the tab and try again',
          { retryable: true, cause: error },
        )
      }
      throw error
    } finally {
      if (abortHandler) signal?.removeEventListener('abort', abortHandler)
    }
    const parsed = validateSchema(ContentRpcResponseSchema, raw)
    if (!parsed.success)
      throw new BrowserAgentError('PROTOCOL_MISMATCH', 'Invalid response from page runtime')
    const response: ContentRpcResponse = parsed.value
    if (response.requestId !== requestId || response.method !== method) {
      throw new BrowserAgentError('PROTOCOL_MISMATCH', 'Mismatched page runtime response')
    }
    if (!response.ok) throw new BrowserCoreError(response.error)
    return response.data as T
  }

  private async cancel(tabId: number, frameId: number, requestId: string): Promise<void> {
    await chrome.tabs
      .sendMessage(
        tabId,
        createRpcRequest('page.cancel', { targetRequestId: requestId }, crypto.randomUUID()),
        { frameId },
      )
      .catch(() => undefined)
  }
}

interface FrameCursor {
  frameId: number
  cursor: string
}

function encodeFrameCursor(cursor: string, frameId: number): string {
  return `${FRAME_CURSOR_PREFIX}${btoa(JSON.stringify({ frameId, cursor }))}`
}

function decodeFrameCursor(value: string): FrameCursor | undefined {
  if (!value.startsWith(FRAME_CURSOR_PREFIX)) return undefined
  try {
    const parsed = JSON.parse(atob(value.slice(FRAME_CURSOR_PREFIX.length))) as Partial<FrameCursor>
    if (
      !Number.isInteger(parsed.frameId) ||
      (parsed.frameId as number) < 0 ||
      typeof parsed.cursor !== 'string' ||
      parsed.cursor.length === 0
    ) {
      throw new Error('Invalid routed cursor')
    }
    return { frameId: parsed.frameId as number, cursor: parsed.cursor }
  } catch (error) {
    throw new BrowserAgentError('INVALID_ARGUMENT', 'Invalid page frame cursor', { cause: error })
  }
}

function routeResponseCursor(response: PageInvokeResponse, frameId: number): PageInvokeResponse {
  if (response.capability !== 'page.read' || !response.output.nextCursor) return response
  return {
    ...response,
    output: {
      ...response.output,
      nextCursor: encodeFrameCursor(response.output.nextCursor, frameId),
    },
  }
}
