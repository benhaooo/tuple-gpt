import type {
  BrowserListTabsInput,
  BrowserArtifactReadOutput,
  MediaControlInput,
  PageFindInput,
  PageIdentity,
  PageInteractInput,
  PageReadInput,
  PageScreenshotInput,
  PageSnapshotInput,
  PageWaitInput,
  TabDescribeInput,
  TabManageInput,
} from '../core'
import { BrowserAgentError } from '../errors'
import type { AccessPolicy, BrowserAccessOperation } from './access-policy'
import { artifactEncoding, type ArtifactStore } from './artifact-store'
import type { ContentRuntimeClient } from './content-runtime-client'
import type { DebuggerSessionManager } from './debugger-session-manager'
import type { NavigationRegistry } from './navigation-registry'
import { assertPageGuard, resolvePageIdentity, type PageGuard } from './page-identity'
import { describeTab } from './tab-describe'
import { manageTab } from './tab-manager'
import type { TabCatalog } from './tab-catalog'

export interface ApiContext {
  signal?: AbortSignal
}

export interface BackgroundApiDeps {
  tabs: TabCatalog
  policy: AccessPolicy
  navigation: NavigationRegistry
  content: ContentRuntimeClient
  debuggerSessions: DebuggerSessionManager
  artifacts: ArtifactStore
}

interface WithPageOptions {
  tier: BrowserAccessOperation
  guard: PageGuard
}

/**
 * The background surface the sidepanel calls through `backgroundApi()`.
 *
 * Each method is one capability. The method name is the route — there is no capability enum, no
 * per-method request/response schema pair and no dispatch switch, because a property access on the
 * client proxy already carries the name over the wire.
 *
 * Every method takes `ApiContext` first; the client strips it, so callers pass only the real
 * arguments. See `Remote<T>` in `../client.ts`.
 */
export function createBackgroundApi(deps: BackgroundApiDeps) {
  const { tabs, navigation, content, debuggerSessions, artifacts } = deps
  /**
   * Annotated explicitly rather than destructured: `assertCanAccess` is an assertion signature,
   * and TypeScript only honors those through a name that carries an explicit type.
   */
  const policy: AccessPolicy = deps.policy

  /**
   * The shared preamble for every page-scoped call: admit the tab, resolve the page identity, and
   * reject a stale guard before the capability runs.
   */
  async function withPage<T>(
    ctx: ApiContext,
    tabId: number,
    options: WithPageOptions,
    run: (page: PageIdentity) => Promise<T>,
  ): Promise<T> {
    if (ctx.signal?.aborted) {
      throw new BrowserAgentError('ABORTED', 'Browser operation was cancelled')
    }
    const tab = await tabs.getTab(tabId)
    policy.assertCanAccess(tab, options.tier)
    const page = await resolvePageIdentity(navigation, tabId, tab)
    if (ctx.signal?.aborted) {
      throw new BrowserAgentError('ABORTED', 'Browser operation was cancelled')
    }
    assertPageGuard(options.guard, page)
    return run(page)
  }

  return {
    // chrome.tabs, this realm
    listTabs: (_ctx: ApiContext, input: BrowserListTabsInput = {}) => tabs.list(input),

    describeTab: (ctx: ApiContext, tabId: number, input: TabDescribeInput) =>
      describeTab({ tabs, navigation, content }, tabId, input, ctx.signal),

    manageTab: (ctx: ApiContext, tabId: number, input: TabManageInput, guard: PageGuard = {}) =>
      withPage(ctx, tabId, { tier: 'manage', guard }, () =>
        manageTab({ tabs, debuggerSessions }, tabId, input),
      ),

    // content script, via chrome.tabs.sendMessage
    readPage: (ctx: ApiContext, tabId: number, input: PageReadInput, guard: PageGuard = {}) =>
      withPage(ctx, tabId, { tier: 'read', guard }, async page => {
        const response = await content.invoke(tabId, { capability: 'page.read', input }, ctx.signal)
        if (response.capability !== 'page.read') {
          throw new BrowserAgentError('PROTOCOL_MISMATCH', 'Unexpected page runtime response')
        }
        return { ...response.output, page }
      }),

    findInPage: (ctx: ApiContext, tabId: number, input: PageFindInput, guard: PageGuard = {}) =>
      withPage(ctx, tabId, { tier: 'find', guard }, async page => {
        const response = await content.invoke(tabId, { capability: 'page.find', input }, ctx.signal)
        if (response.capability !== 'page.find') {
          throw new BrowserAgentError('PROTOCOL_MISMATCH', 'Unexpected page runtime response')
        }
        return { ...response.output, page }
      }),

    // CDP, this realm
    snapshot: (ctx: ApiContext, tabId: number, input: PageSnapshotInput, guard: PageGuard = {}) =>
      withPage(ctx, tabId, { tier: 'debugger', guard }, page =>
        debuggerSessions.snapshot(tabId, page, input, ctx.signal),
      ),

    screenshot: (
      ctx: ApiContext,
      tabId: number,
      input: PageScreenshotInput,
      guard: PageGuard = {},
    ) =>
      withPage(ctx, tabId, { tier: 'debugger', guard }, page =>
        debuggerSessions.screenshot(tabId, page, input, ctx.signal),
      ),

    interact: (ctx: ApiContext, tabId: number, input: PageInteractInput, guard: PageGuard = {}) =>
      withPage(ctx, tabId, { tier: 'interact', guard }, page =>
        debuggerSessions.interact(tabId, page, input, ctx.signal),
      ),

    wait: (ctx: ApiContext, tabId: number, input: PageWaitInput, guard: PageGuard = {}) =>
      withPage(ctx, tabId, { tier: 'debugger', guard }, page =>
        debuggerSessions.wait(tabId, page, input, ctx.signal),
      ),

    controlMedia: (
      ctx: ApiContext,
      tabId: number,
      input: MediaControlInput,
      guard: PageGuard = {},
    ) =>
      withPage(ctx, tabId, { tier: 'interact', guard }, page =>
        debuggerSessions.controlMedia(tabId, page, input, ctx.signal),
      ),

    /**
     * Reads back a payload the capabilities stored out of band (screenshots, snapshots). Not tab
     * scoped, so it takes no guard: the artifact id already pins one past capture.
     */
    readArtifact: async (
      _ctx: ApiContext,
      artifactId: string,
    ): Promise<BrowserArtifactReadOutput> => {
      const record = await artifacts.get(artifactId)
      if (!record) {
        throw new BrowserAgentError(
          'ARTIFACT_NOT_FOUND',
          `Artifact ${artifactId} was not found or expired`,
        )
      }
      return {
        artifact: artifacts.toRef(record),
        encoding: artifactEncoding(record.mimeType),
        data: record.data,
      }
    },
  }
}

export type BackgroundApi = ReturnType<typeof createBackgroundApi>

/**
 * The dispatch. `hasOwnProperty` is the whole allowlist: only the object literal above is
 * reachable, so a crafted `path` cannot walk the prototype chain to `constructor` or `toString`.
 */
export function invokeApiMethod(
  api: BackgroundApi,
  path: string,
  args: readonly unknown[],
  signal?: AbortSignal,
): Promise<unknown> {
  if (!Object.prototype.hasOwnProperty.call(api, path)) {
    throw new BrowserAgentError('INVALID_ARGUMENT', `Unknown background api method: ${path}`)
  }
  const method = api[path as keyof BackgroundApi] as (
    ctx: ApiContext,
    ...rest: unknown[]
  ) => Promise<unknown>
  return Promise.resolve(method({ signal }, ...args))
}
