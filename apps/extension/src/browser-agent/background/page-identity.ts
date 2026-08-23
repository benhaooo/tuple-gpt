import type { PageIdentity } from '../core'
import { BrowserAgentError } from '../errors'
import type { NavigationRegistry } from './navigation-registry'

export interface PageGuard {
  expectedDocumentId?: string
  expectedRevision?: number
}

/**
 * The single source of page identity: `NavigationRegistry.sessionId` carries Chrome's own
 * `documentId`, and `revision` counts same-document URL changes. Nothing here consults the content
 * runtime, so every caller compares guards in one id space.
 *
 * The tab is passed in rather than fetched. The caller already ran `TabCatalog.getTab` for its
 * access check, and that is the only `chrome.tabs.get` this path needs.
 */
export async function resolvePageIdentity(
  navigation: NavigationRegistry,
  tabId: number,
  tab: chrome.tabs.Tab,
): Promise<PageIdentity> {
  const nav = await navigation.get(tabId)
  return {
    title: tab.title || nav.url,
    url: nav.url,
    documentId: nav.sessionId,
    revision: nav.revision,
  }
}

export function assertPageGuard(guard: PageGuard, page: PageIdentity): void {
  if (guard.expectedDocumentId && guard.expectedDocumentId !== page.documentId)
    throw new BrowserAgentError('PAGE_CHANGED', 'The tab document changed', { retryable: true })
  if (guard.expectedRevision !== undefined && guard.expectedRevision !== page.revision)
    throw new BrowserAgentError('PAGE_CHANGED', 'The tab URL changed', { retryable: true })
}
