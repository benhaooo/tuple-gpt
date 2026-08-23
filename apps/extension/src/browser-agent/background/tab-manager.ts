import type { TabManageInput, TabManageOutput } from '../core'
import { BrowserAgentError } from '../errors'
import type { DebuggerSessionManager } from './debugger-session-manager'
import { toTabDescriptor, type TabCatalog } from './tab-catalog'

export interface TabManagerDeps {
  tabs: TabCatalog
  debuggerSessions: DebuggerSessionManager
}

/**
 * `chrome.tabs.update`/`create` return a tab whose `id` and `url` are optional in the typings,
 * but `toTabDescriptor` needs both. This narrows once so each branch below can use the tab
 * directly afterwards.
 */
function assertTab(
  tab: chrome.tabs.Tab | undefined,
  code: 'TAB_NOT_FOUND' | 'PAGE_UNREACHABLE' | 'INTERNAL',
  message: string,
): asserts tab is chrome.tabs.Tab & { id: number; url: string } {
  if (!tab?.id || !tab.url) throw new BrowserAgentError(code, message)
}

function assertNavigableUrl(value: string): void {
  let url: URL
  try {
    url = new URL(value)
  } catch (error) {
    throw new BrowserAgentError('INVALID_ARGUMENT', 'Navigation URL is invalid', { cause: error })
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new BrowserAgentError(
      'PERMISSION_DENIED',
      `Navigation to ${url.protocol} URLs is not allowed`,
    )
  }
}

/**
 * The `tab.manage` actions. All of them are `chrome.tabs` calls in this realm — no content
 * runtime and no debugger involved, which is why this capability keeps working on a tab whose
 * content script is gone.
 */
export async function manageTab(
  deps: TabManagerDeps,
  tabId: number,
  input: TabManageInput,
): Promise<TabManageOutput> {
  switch (input.action) {
    case 'close': {
      await chrome.tabs.remove(tabId)
      // A debugger session outlives its tab unless it is released explicitly.
      await deps.debuggerSessions.detach(tabId)
      return { action: input.action, closed: true }
    }
    case 'activate': {
      const tab = await chrome.tabs.update(tabId, { active: true })
      assertTab(tab, 'TAB_NOT_FOUND', 'Activated tab unavailable')
      if (tab.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true })
      return { action: input.action, closed: false, tab: toTabDescriptor(tab) }
    }
    case 'reload': {
      await chrome.tabs.reload(tabId, { bypassCache: input.bypassCache })
      return {
        action: input.action,
        closed: false,
        tab: toTabDescriptor(await deps.tabs.getTab(tabId)),
      }
    }
    case 'create': {
      const url = input.url ?? 'https://www.google.com/'
      assertNavigableUrl(url)
      const tab = await chrome.tabs.create({ url, active: input.active ?? true })
      assertTab(tab, 'INTERNAL', 'Created tab unavailable')
      return {
        action: input.action,
        closed: false,
        createdTabId: tab.id,
        tab: toTabDescriptor(tab),
      }
    }
    case 'navigate': {
      assertNavigableUrl(input.url)
      const tab = await chrome.tabs.update(tabId, { url: input.url })
      assertTab(tab, 'PAGE_UNREACHABLE', 'Navigation failed')
      return { action: input.action, closed: false, tab: toTabDescriptor(tab) }
    }
    case 'go_back':
    case 'go_forward': {
      if (input.action === 'go_back') await chrome.tabs.goBack(tabId)
      else await chrome.tabs.goForward(tabId)
      return {
        action: input.action,
        closed: false,
        tab: toTabDescriptor(await deps.tabs.getTab(tabId)),
      }
    }
  }
}
