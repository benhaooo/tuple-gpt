import type {
  BrowserListTabsInput,
  BrowserListTabsOutput,
  BrowserTabSummary,
  TabDescriptor,
} from '@tuple-gpt/browser-core'
import { BrowserAgentError } from '../errors'
import { AccessPolicy } from './access-policy'

export function toTabDescriptor(tab: chrome.tabs.Tab & { id: number; url: string }): TabDescriptor {
  return {
    tabId: tab.id,
    windowId: tab.windowId,
    title: tab.title || tab.url,
    url: tab.url,
    active: tab.active,
    pinned: tab.pinned,
    incognito: tab.incognito,
    ...(tab.audible === undefined ? {} : { audible: tab.audible }),
    ...(tab.discarded === undefined ? {} : { discarded: tab.discarded }),
    ...(tab.status === 'loading' || tab.status === 'complete' || tab.status === 'unloaded'
      ? { status: tab.status }
      : {}),
  }
}

function toSummary(tab: chrome.tabs.Tab & { id: number; url: string }): BrowserTabSummary {
  const descriptor = toTabDescriptor(tab)
  const { incognito: _incognito, status: _status, ...summary } = descriptor
  return summary
}

export class TabCatalog {
  constructor(private readonly accessPolicy: AccessPolicy) {}

  async getTab(tabId: number): Promise<chrome.tabs.Tab & { id: number; url: string }> {
    try {
      const tab = await chrome.tabs.get(tabId)
      this.accessPolicy.assertCanAccess(tab, 'describe')
      return tab
    } catch (error) {
      if (error instanceof BrowserAgentError) throw error
      throw new BrowserAgentError('TAB_NOT_FOUND', `Tab ${tabId} was not found`, { cause: error })
    }
  }

  async list(input: BrowserListTabsInput = {}): Promise<BrowserListTabsOutput> {
    const tabs = await chrome.tabs.query(
      input.scope === 'active'
        ? { active: true, currentWindow: true }
        : input.scope === 'current_window'
          ? { currentWindow: true }
          : {},
    )
    const query = input.query?.toLocaleLowerCase()
    const available = tabs.filter(tab => {
      if (!this.accessPolicy.canAccess(tab)) return false
      if (!query) return true
      return `${tab.title ?? ''}\n${tab.url ?? ''}`.toLocaleLowerCase().includes(query)
    }) as Array<chrome.tabs.Tab & { id: number; url: string }>
    const limit = input.limit ?? 100
    return { tabs: available.slice(0, limit).map(toSummary), truncated: available.length > limit }
  }
}
