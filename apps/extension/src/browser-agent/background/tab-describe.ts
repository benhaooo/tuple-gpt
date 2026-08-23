import {
  BrowserCoreError,
  CapabilitySchemas,
  type CapabilityId,
  type TabDescribeOutput,
} from '../core'
import type { ContentRuntimeClient } from './content-runtime-client'
import type { NavigationRegistry } from './navigation-registry'
import { resolvePageIdentity } from './page-identity'
import { toTabDescriptor, type TabCatalog } from './tab-catalog'

export interface TabDescribeDeps {
  tabs: TabCatalog
  navigation: NavigationRegistry
  content: ContentRuntimeClient
}

/**
 * The capabilities implemented by the content script. Everything else in `CapabilitySchemas`
 * is served from this realm (`chrome.tabs` or CDP) and is therefore always available on a tab
 * the access policy already admitted.
 *
 * Listing the content-backed side rather than the background-backed side is deliberate: a new
 * background capability needs no edit here, and a new content capability fails loudly by
 * reporting itself unavailable until it is added.
 */
const ContentBackedCapabilities = new Set<CapabilityId>(['page.read', 'page.find'])

/**
 * The one request that must still answer for a tab whose content runtime is unreachable, so it
 * cannot go through `withPage` — an unreachable runtime degrades the answer instead of failing it.
 */
export async function describeTab(
  deps: TabDescribeDeps,
  tabId: number,
  input: { includeCapabilities?: boolean },
  signal?: AbortSignal,
): Promise<TabDescribeOutput> {
  const tab = await deps.tabs.getTab(tabId)
  const page = await resolvePageIdentity(deps.navigation, tabId, tab)
  let advertised = new Set<string>()
  if (input.includeCapabilities !== false) {
    try {
      const result = await deps.content.describe(tabId, signal)
      advertised = new Set(result.capabilities.map(item => item.id))
    } catch (error) {
      // An unavailable content runtime is a valid degraded result for describe, but an
      // explicit cancellation must still terminate the RPC instead of being swallowed here.
      if (signal?.aborted || (error instanceof BrowserCoreError && error.code === 'ABORTED')) {
        throw error
      }
      // A tab without a reachable content runtime still reports its background-only capabilities.
    }
  }
  const capabilities = (Object.keys(CapabilitySchemas) as CapabilityId[]).map(id => {
    const contentBacked = ContentBackedCapabilities.has(id)
    const available = contentBacked ? advertised.has(id) : true
    return {
      id,
      version: 1 as const,
      available,
      ...(available ? {} : { reason: 'Not advertised by page runtime' }),
    }
  })
  return { tab: toTabDescriptor(tab), page, capabilities }
}
