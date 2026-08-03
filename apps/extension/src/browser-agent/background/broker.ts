import {
  CapabilitySchemas,
  type BrowserListTabsInput,
  type BrowserListTabsOutput,
  type BrokerInvokeRequest,
  type BrokerInvokeResponse,
  type PageDescribeOutput,
  type PageIdentity,
  type TabManageInput,
  type TabManageOutput,
} from '@tuple-gpt/browser-core'
import { BrowserAgentError } from '../errors'
import type { BrowserAgentGateway } from '../types'
import { AccessPolicy } from './access-policy'
import { ContentRuntimeClient } from './content-runtime-client'
import { DebuggerSessionManager } from './debugger-session-manager'
import { NavigationRegistry } from './navigation-registry'
import { TabCatalog, toTabDescriptor } from './tab-catalog'

export class BrowserAgentBroker implements BrowserAgentGateway {
  constructor(
    private readonly tabs: TabCatalog,
    private readonly policy: AccessPolicy,
    private readonly navigation: NavigationRegistry,
    private readonly content: ContentRuntimeClient,
    private readonly debuggerSessions: DebuggerSessionManager,
  ) {}
  listTabs(input: BrowserListTabsInput = {}): Promise<BrowserListTabsOutput> {
    return this.tabs.list(input)
  }
  describePage(tabId: number, signal?: AbortSignal): Promise<PageDescribeOutput> {
    return this.content.describe(tabId, signal)
  }

  async invoke(request: BrokerInvokeRequest, signal?: AbortSignal): Promise<BrokerInvokeResponse> {
    const tab = await this.tabs.getTab(request.tabId)
    const operation =
      request.capability === 'tab.manage'
        ? 'manage'
        : request.capability === 'page.interact' || request.capability === 'media.control'
          ? 'interact'
          : 'debugger'
    this.policy.assertCanAccess(tab, operation)
    if (request.capability === 'tab.describe')
      return this.describeTab(request.tabId, request.input, signal)
    if (request.capability === 'tab.manage') {
      const page = await this.pageIdentity(request.tabId, signal, false)
      this.assertGuard(request, page)
      return {
        tabId: request.tabId,
        capability: request.capability,
        output: await this.manageTab(request.tabId, request.input),
      }
    }
    const page = await this.pageIdentity(request.tabId, signal)
    this.assertGuard(request, page)
    if (
      request.capability === 'page.read' ||
      request.capability === 'page.find' ||
      request.capability === 'media.transcript'
    ) {
      const response = await this.content.invoke(
        request.tabId,
        { capability: request.capability, input: request.input } as never,
        signal,
      )
      return {
        tabId: request.tabId,
        capability: request.capability,
        output: response.output,
      } as BrokerInvokeResponse
    }
    if (request.capability === 'page.snapshot')
      return {
        tabId: request.tabId,
        capability: request.capability,
        output: await this.debuggerSessions.snapshot(request.tabId, page, request.input),
      }
    if (request.capability === 'page.screenshot')
      return {
        tabId: request.tabId,
        capability: request.capability,
        output: await this.debuggerSessions.screenshot(request.tabId, page, request.input),
      }
    if (request.capability === 'page.interact')
      return {
        tabId: request.tabId,
        capability: request.capability,
        output: await this.debuggerSessions.interact(request.tabId, page, request.input),
      }
    if (request.capability === 'page.wait')
      return {
        tabId: request.tabId,
        capability: request.capability,
        output: await this.debuggerSessions.wait(request.tabId, page, request.input),
      }
    return {
      tabId: request.tabId,
      capability: 'media.control',
      output: await this.debuggerSessions.controlMedia(request.tabId, page, request.input),
    }
  }

  private async pageIdentity(
    tabId: number,
    signal?: AbortSignal,
    requireRuntime = true,
  ): Promise<PageIdentity> {
    try {
      return (await this.content.describe(tabId, signal)).page
    } catch (error) {
      if (requireRuntime) throw error
      const tab = await this.tabs.getTab(tabId)
      const nav = await this.navigation.get(tabId)
      return {
        title: tab.title || nav.url,
        url: nav.url,
        documentId: nav.sessionId,
        revision: nav.revision,
      }
    }
  }
  private assertGuard(request: BrokerInvokeRequest, page: PageIdentity): void {
    if (request.expectedDocumentId && request.expectedDocumentId !== page.documentId)
      throw new BrowserAgentError('PAGE_CHANGED', 'The tab document changed', { retryable: true })
    if (request.expectedRevision !== undefined && request.expectedRevision !== page.revision)
      throw new BrowserAgentError('PAGE_CHANGED', 'The tab URL changed', { retryable: true })
  }

  private async describeTab(
    tabId: number,
    input: { includeCapabilities?: boolean },
    signal?: AbortSignal,
  ): Promise<BrokerInvokeResponse> {
    const tab = await this.tabs.getTab(tabId)
    let page: PageDescribeOutput['page'] | undefined
    let advertised = new Set<string>()
    if (input.includeCapabilities !== false) {
      try {
        const result = await this.content.describe(tabId, signal)
        page = result.page
        advertised = new Set(result.capabilities.map(item => item.id))
      } catch {
        // A tab without a reachable content runtime still reports its background-only capabilities.
      }
    }
    const capabilities = Object.keys(CapabilitySchemas).map(id => ({
      id,
      version: 1 as const,
      available:
        id.startsWith('tab.') ||
        id === 'page.snapshot' ||
        id === 'page.screenshot' ||
        id === 'page.interact' ||
        id === 'page.wait' ||
        id === 'media.control' ||
        advertised.has(id),
      ...(!advertised.has(id) && ['page.read', 'page.find', 'media.transcript'].includes(id)
        ? { reason: 'Not advertised by page runtime' }
        : {}),
    }))
    return {
      tabId,
      capability: 'tab.describe',
      output: { tab: toTabDescriptor(tab), ...(page ? { page } : {}), capabilities },
    } as BrokerInvokeResponse
  }

  private async manageTab(tabId: number, input: TabManageInput): Promise<TabManageOutput> {
    if (input.action === 'close') {
      await chrome.tabs.remove(tabId)
      await this.debuggerSessions.detach(tabId)
      return { action: input.action, closed: true }
    }
    if (input.action === 'activate') {
      const tab = await chrome.tabs.update(tabId, { active: true })
      if (!tab?.id || !tab.url)
        throw new BrowserAgentError('TAB_NOT_FOUND', 'Activated tab unavailable')
      if (tab.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true })
      return {
        action: input.action,
        closed: false,
        tab: toTabDescriptor(tab as chrome.tabs.Tab & { id: number; url: string }),
      }
    }
    if (input.action === 'reload') {
      await chrome.tabs.reload(tabId, { bypassCache: input.bypassCache })
      return {
        action: input.action,
        closed: false,
        tab: toTabDescriptor(await this.tabs.getTab(tabId)),
      }
    }
    if (input.action === 'create') {
      const url = input.url ?? 'https://www.google.com/'
      this.assertNavigableUrl(url)
      const tab = await chrome.tabs.create({ url, active: input.active ?? true })
      if (!tab?.id || !tab.url) throw new BrowserAgentError('INTERNAL', 'Created tab unavailable')
      return {
        action: input.action,
        closed: false,
        createdTabId: tab.id,
        tab: toTabDescriptor(tab as chrome.tabs.Tab & { id: number; url: string }),
      }
    }
    if (input.action === 'navigate') {
      this.assertNavigableUrl(input.url)
      const tab = await chrome.tabs.update(tabId, { url: input.url })
      if (!tab?.id || !tab.url) throw new BrowserAgentError('PAGE_UNREACHABLE', 'Navigation failed')
      return {
        action: input.action,
        closed: false,
        tab: toTabDescriptor(tab as chrome.tabs.Tab & { id: number; url: string }),
      }
    }
    if (input.action === 'go_back') await chrome.tabs.goBack(tabId)
    else await chrome.tabs.goForward(tabId)
    return {
      action: input.action,
      closed: false,
      tab: toTabDescriptor(await this.tabs.getTab(tabId)),
    }
  }

  private assertNavigableUrl(value: string): void {
    let url: URL
    try {
      url = new URL(value)
    } catch (error) {
      throw new BrowserAgentError('INVALID_ARGUMENT', 'Navigation URL is invalid', {
        cause: error,
      })
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new BrowserAgentError(
        'PERMISSION_DENIED',
        `Navigation to ${url.protocol} URLs is not allowed`,
      )
    }
  }
}
