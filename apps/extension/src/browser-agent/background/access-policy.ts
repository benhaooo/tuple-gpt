import { BrowserAgentError } from '../errors'

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:'])
const BLOCKED_HOSTS = new Set(['chrome.google.com', 'chromewebstore.google.com'])

export type BrowserAccessOperation =
  | 'describe'
  | 'manage'
  | 'read'
  | 'find'
  | 'transcript'
  | 'debugger'
  | 'interact'

export interface BrowserAccessScope {
  allowedTabIds?: ReadonlySet<number>
}

export class AccessPolicy {
  constructor(private readonly scope: BrowserAccessScope = {}) {}

  canAccess(tab: chrome.tabs.Tab): boolean {
    if (tab.id === undefined || !tab.url || tab.incognito) return false
    if (this.scope.allowedTabIds && !this.scope.allowedTabIds.has(tab.id)) return false

    try {
      const url = new URL(tab.url)
      return ALLOWED_PROTOCOLS.has(url.protocol) && !BLOCKED_HOSTS.has(url.hostname)
    } catch {
      return false
    }
  }

  assertCanAccess(
    tab: chrome.tabs.Tab,
    operation: BrowserAccessOperation,
  ): asserts tab is chrome.tabs.Tab & { id: number; url: string } {
    if (tab.id === undefined || !tab.url) {
      throw new BrowserAgentError('TAB_NOT_FOUND', 'The target tab is unavailable')
    }

    if (tab.incognito) {
      throw new BrowserAgentError(
        'PERMISSION_DENIED',
        `Tab ${tab.id} is an incognito tab and is outside the browser-agent access scope`,
      )
    }

    if (this.scope.allowedTabIds && !this.scope.allowedTabIds.has(tab.id)) {
      throw new BrowserAgentError(
        'PERMISSION_DENIED',
        `Tab ${tab.id} is outside the current browser-agent access scope`,
      )
    }

    let url: URL
    try {
      url = new URL(tab.url)
    } catch (error) {
      throw new BrowserAgentError('PAGE_UNREACHABLE', `Tab ${tab.id} has an invalid URL`, {
        cause: error,
      })
    }

    if (!ALLOWED_PROTOCOLS.has(url.protocol) || BLOCKED_HOSTS.has(url.hostname)) {
      throw new BrowserAgentError(
        'PAGE_UNREACHABLE',
        `${operation} is not available for ${url.protocol}//${url.hostname} pages`,
      )
    }
  }
}
