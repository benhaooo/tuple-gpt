import { BrowserAgentError } from '../errors'
import type { PageRef } from '../types'

interface NavigationState extends PageRef {
  documentId?: string
}

export class NavigationRegistry {
  private readonly states = new Map<number, NavigationState>()
  private started = false

  private readonly onTabUpdated = (
    tabId: number,
    changeInfo: chrome.tabs.TabChangeInfo,
    tab: chrome.tabs.Tab,
  ) => {
    if (changeInfo.url) {
      this.recordUrlChange(tabId, changeInfo.url)
    } else if (tab.url && !this.states.has(tabId)) {
      this.states.set(tabId, this.createState(tabId, tab.url))
    }
  }

  private readonly onTabRemoved = (tabId: number) => {
    this.states.delete(tabId)
  }

  private readonly onCommitted = (
    details: chrome.webNavigation.WebNavigationTransitionCallbackDetails,
  ) => {
    if (details.frameId !== 0) return
    this.recordDocumentChange(details.tabId, details.url, details.documentId)
  }

  private readonly onHistoryStateUpdated = (
    details: chrome.webNavigation.WebNavigationTransitionCallbackDetails,
  ) => {
    if (details.frameId !== 0) return
    this.recordUrlChange(details.tabId, details.url)
  }

  start(): void {
    if (this.started) return
    this.started = true
    chrome.tabs.onUpdated.addListener(this.onTabUpdated)
    chrome.tabs.onRemoved.addListener(this.onTabRemoved)
    chrome.webNavigation.onCommitted.addListener(this.onCommitted)
    chrome.webNavigation.onHistoryStateUpdated.addListener(this.onHistoryStateUpdated)
  }

  dispose(): void {
    if (!this.started) return
    this.started = false
    chrome.tabs.onUpdated.removeListener(this.onTabUpdated)
    chrome.tabs.onRemoved.removeListener(this.onTabRemoved)
    chrome.webNavigation.onCommitted.removeListener(this.onCommitted)
    chrome.webNavigation.onHistoryStateUpdated.removeListener(this.onHistoryStateUpdated)
    this.states.clear()
  }

  async get(tabId: number): Promise<PageRef> {
    const existing = this.states.get(tabId)
    if (existing) return { ...existing }

    try {
      const tab = await chrome.tabs.get(tabId)
      if (!tab.url) {
        throw new BrowserAgentError('TAB_NOT_FOUND', `Tab ${tabId} has no URL`)
      }
      const state = this.createState(tabId, tab.url)
      this.states.set(tabId, state)
      return { ...state }
    } catch (error) {
      if (error instanceof BrowserAgentError) throw error
      throw new BrowserAgentError('TAB_NOT_FOUND', `Tab ${tabId} was not found`, { cause: error })
    }
  }

  assertCurrent(current: PageRef, expected: { revision?: number; sessionId?: string }): void {
    if (expected.revision !== undefined && expected.revision !== current.revision) {
      throw new BrowserAgentError('PAGE_CHANGED', 'The tab navigated after it was selected', {
        retryable: true,
        details: current,
      })
    }
    if (expected.sessionId !== undefined && expected.sessionId !== current.sessionId) {
      throw new BrowserAgentError('PAGE_CHANGED', 'The tab document has changed', {
        retryable: true,
        details: current,
      })
    }
  }

  private createState(tabId: number, url: string, documentId?: string): NavigationState {
    return {
      tabId,
      url,
      revision: 0,
      sessionId: crypto.randomUUID(),
      ...(documentId ? { documentId } : {}),
    }
  }

  private recordUrlChange(tabId: number, url: string): void {
    const current = this.states.get(tabId)
    if (!current) {
      this.states.set(tabId, this.createState(tabId, url))
      return
    }
    if (current.url === url) return
    this.states.set(tabId, { ...current, url, revision: current.revision + 1 })
  }

  private recordDocumentChange(tabId: number, url: string, documentId?: string): void {
    const current = this.states.get(tabId)
    if (current?.documentId && documentId && current.documentId === documentId) {
      this.recordUrlChange(tabId, url)
      return
    }

    this.states.set(tabId, this.createState(tabId, url, documentId))
  }
}
