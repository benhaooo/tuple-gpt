import {
  BrowserRpcVersion,
  CapabilitySchemas,
  ContentRpcRequestSchema,
  createRpcErrorResponse,
  createRpcSuccessResponse,
  normalizeBrowserError,
  validateSchema,
  type ContentRpcRequest,
  type CapabilityDescriptor,
  type PageIdentity,
  type PageInvokeRequest,
} from '@tuple-gpt/browser-core'
import { throwIfAborted } from './abort'
import { createCapabilityRegistry, type PageRuntimeContext } from './capability-registry'

export class PageCapabilityRuntime {
  private readonly registry = createCapabilityRegistry()
  private readonly documentId = crypto.randomUUID()
  private readonly controllers = new Map<string, AbortController>()
  private readonly providerLoads = new Map<string, Promise<void>>()
  private url = location.href
  private revision = 0

  constructor() {
    window.addEventListener('hashchange', this.handleHistoryNavigation)
    window.addEventListener('popstate', this.handleHistoryNavigation)
  }

  private readonly handleHistoryNavigation = () => this.syncPage(true)

  private syncPage(forceRevision = false): void {
    const nextUrl = location.href
    if (!forceRevision && nextUrl === this.url) return
    this.url = nextUrl
    this.revision++
  }

  private page(): PageIdentity {
    this.syncPage()
    return {
      title: document.title,
      url: this.url,
      documentId: this.documentId,
      revision: this.revision,
    }
  }

  private context(signal: AbortSignal): PageRuntimeContext {
    return { document, window, page: this.page(), signal }
  }

  async describe(signal: AbortSignal) {
    throwIfAborted(signal)
    const context = this.context(signal)
    return {
      runtimeVersion: BrowserRpcVersion,
      page: context.page,
      capabilities: this.describeCapabilities(context),
    }
  }

  async invoke(request: PageInvokeRequest, signal: AbortSignal) {
    throwIfAborted(signal)
    await this.ensureProviders(request.capability, this.page().url)
    throwIfAborted(signal)
    const output = await this.registry.invoke(
      request.capability,
      request.input,
      this.context(signal),
    )
    return { capability: request.capability, output }
  }

  begin(requestId: string): AbortSignal {
    this.controllers.get(requestId)?.abort()
    const controller = new AbortController()
    this.controllers.set(requestId, controller)
    return controller.signal
  }

  finish(requestId: string): void {
    this.controllers.delete(requestId)
  }
  cancel(requestId: string): boolean {
    const controller = this.controllers.get(requestId)
    controller?.abort()
    return !!controller
  }

  dispose(): void {
    window.removeEventListener('hashchange', this.handleHistoryNavigation)
    window.removeEventListener('popstate', this.handleHistoryNavigation)
    for (const controller of this.controllers.values()) controller.abort()
    this.controllers.clear()
  }

  private describeCapabilities(context: PageRuntimeContext): CapabilityDescriptor[] {
    const capabilities: CapabilityDescriptor[] = []
    if (context.document.documentElement) {
      capabilities.push({ id: 'page.read', version: CapabilitySchemas['page.read'].version })
    }
    if (context.document.body) {
      capabilities.push({ id: 'page.find', version: CapabilitySchemas['page.find'].version })
    }
    if (isSupportedVideoPage(context.page.url)) {
      capabilities.push({
        id: 'media.transcript',
        version: CapabilitySchemas['media.transcript'].version,
      })
    }
    return capabilities.sort((left, right) => left.id.localeCompare(right.id))
  }

  private ensureProviders(capability: PageInvokeRequest['capability'], url: string): Promise<void> {
    const group = capability === 'media.transcript' ? transcriptProviderGroup(url) : 'generic'
    const existing = this.providerLoads.get(group)
    if (existing) return existing
    const load = this.loadProviders(group).catch(error => {
      this.providerLoads.delete(group)
      throw error
    })
    this.providerLoads.set(group, load)
    return load
  }

  private async loadProviders(group: string): Promise<void> {
    if (group === 'generic') {
      const { GenericPageFindProvider, GenericPageReadProvider } =
        await import('./providers/generic')
      this.registry.register(new GenericPageReadProvider())
      this.registry.register(new GenericPageFindProvider())
      return
    }
    if (group === 'youtube') {
      const { YouTubeTranscriptProvider } = await import('./providers/youtube')
      this.registry.register(new YouTubeTranscriptProvider())
      return
    }
    if (group === 'bilibili') {
      const { BilibiliTranscriptProvider } = await import('./providers/bilibili')
      this.registry.register(new BilibiliTranscriptProvider())
    }
  }
}

function transcriptProviderGroup(value: string): 'youtube' | 'bilibili' | 'unsupported' {
  const url = new URL(value)
  if (url.hostname === 'youtube.com' || url.hostname.endsWith('.youtube.com')) return 'youtube'
  if (url.hostname === 'bilibili.com' || url.hostname.endsWith('.bilibili.com')) return 'bilibili'
  return 'unsupported'
}

function isSupportedVideoPage(value: string): boolean {
  const url = new URL(value)
  const group = transcriptProviderGroup(value)
  if (group === 'youtube') return url.pathname === '/watch' && !!url.searchParams.get('v')
  if (group === 'bilibili') return url.pathname.startsWith('/video/')
  return false
}

export function registerPageCapabilityRuntime(runtime = new PageCapabilityRuntime()): () => void {
  const listener: Parameters<typeof chrome.runtime.onMessage.addListener>[0] = (
    message,
    sender,
    sendResponse,
  ) => {
    if (sender.id && sender.id !== chrome.runtime.id) return false
    const parsed = validateSchema(ContentRpcRequestSchema, message)
    if (!parsed.success) return false
    const request: ContentRpcRequest = parsed.value
    if (request.method === 'page.cancel') {
      sendResponse(
        createRpcSuccessResponse(request.method, request.requestId, {
          cancelled: runtime.cancel(request.payload.targetRequestId),
        }),
      )
      return false
    }
    const signal = runtime.begin(request.requestId)
    Promise.resolve(
      request.method === 'page.describe'
        ? runtime.describe(signal)
        : runtime.invoke(request.payload, signal),
    )
      .then(data => sendResponse(createRpcSuccessResponse(request.method, request.requestId, data)))
      .catch(error =>
        sendResponse(
          createRpcErrorResponse(request.method, request.requestId, normalizeBrowserError(error)),
        ),
      )
      .finally(() => runtime.finish(request.requestId))
    return true
  }
  chrome.runtime.onMessage.addListener(listener)
  return () => {
    chrome.runtime.onMessage.removeListener(listener)
    runtime.dispose()
  }
}
