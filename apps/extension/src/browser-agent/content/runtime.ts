import {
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
} from '../core'
import { throwIfAborted } from './abort'

export interface PageRuntimeContext {
  document: Document
  window: Window
  page: PageIdentity
  signal: AbortSignal
}

interface PageHandlers {
  read: import('./providers/generic').GenericPageReadProvider
  find: import('./providers/generic').GenericPageFindProvider
}

export class PageCapabilityRuntime {
  private readonly documentId = crypto.randomUUID()
  private readonly controllers = new Map<string, AbortController>()
  private providerLoad: Promise<PageHandlers> | null = null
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

  /**
   * Reports only which capabilities this page can serve. Page identity is the background realm's
   * job (`NavigationRegistry`), so the identity this runtime keeps stays internal — it exists to
   * scope pagination cursors, not to be compared against a caller's guard.
   */
  async describe(signal: AbortSignal) {
    throwIfAborted(signal)
    return { capabilities: this.describeCapabilities(this.context(signal)) }
  }

  async invoke(request: PageInvokeRequest, signal: AbortSignal) {
    throwIfAborted(signal)
    const handlers = await this.ensureProviders()
    throwIfAborted(signal)
    const context = this.context(signal)
    if (request.capability === 'page.read') {
      return {
        capability: request.capability,
        output: handlers.read.execute(request.input, context),
      }
    }
    return {
      capability: request.capability,
      output: handlers.find.execute(request.input, context),
    }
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
    return capabilities.sort((left, right) => left.id.localeCompare(right.id))
  }

  private ensureProviders(): Promise<PageHandlers> {
    if (this.providerLoad) return this.providerLoad
    const load = this.loadProviders().catch(error => {
      this.providerLoad = null
      throw error
    })
    this.providerLoad = load
    return load
  }

  private async loadProviders(): Promise<PageHandlers> {
    const { GenericPageFindProvider, GenericPageReadProvider } = await import('./providers/generic')
    return {
      read: new GenericPageReadProvider(),
      find: new GenericPageFindProvider(),
    }
  }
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
