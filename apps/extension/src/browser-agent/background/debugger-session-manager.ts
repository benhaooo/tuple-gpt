import type {
  ElementSnapshot,
  MediaControlInput,
  MediaControlOutput,
  PageIdentity,
  PageInteractInput,
  PageInteractOutput,
  PageScreenshotInput,
  PageScreenshotOutput,
  PageSnapshotInput,
  PageSnapshotOutput,
  PageWaitInput,
  PageWaitOutput,
} from '@tuple-gpt/browser-core'
import { BrowserAgentError } from '../errors'
import { decodeCursor, encodeCursor } from '../content/pagination'
import { ArtifactStore } from './artifact-store'

const MAX_ATTACHED_TABS = 4
const SNAPSHOT_TTL_MS = 2 * 60_000
const SCREENSHOT_GUARD_TTL_MS = 2 * 60_000
const DETACH_BLOCK_TTL_MS = 30_000
const MAX_SNAPSHOTS_PER_DOCUMENT = 3

interface DebuggerSessionState {
  tabId: number
  debuggerSessionId: string
  attachedAt: number
  lastUsedAt: number
  activeCalls: number
}

interface DetachBlock {
  code: 'DEBUGGER_BUSY' | 'DEBUGGER_DETACHED'
  reason: string
  expiresAt: number
}

interface ElementHandle {
  tabId: number
  documentId: string
  revision: number
  debuggerSessionId: string
  snapshotId: string
  expiresAt: number
  frameId?: string
  backendNodeId?: number
  bounds?: { x: number; y: number; width: number; height: number }
}

interface RawAxNode {
  nodeId?: string
  frameId?: string
  backendDOMNodeId?: number
  role?: { value?: string }
  name?: { value?: string }
  description?: { value?: string }
  value?: { value?: string }
  properties?: Array<{ name: string; value?: { value?: unknown } }>
  ignored?: boolean
}

interface SnapshotCache {
  tabId: number
  page: PageIdentity
  debuggerSessionId: string
  format: 'accessibility' | 'dom'
  artifact: PageSnapshotOutput['artifact']
  nodes: RawAxNode[]
  elementRefs: string[]
  capturedAt: string
  sequence: number
  expiresAt: number
}

interface ScreenshotGuard {
  tabId: number
  documentId: string
  revision: number
  debuggerSessionId: string
  capturedAt: number
  fullPage: boolean
  clipX: number
  clipY: number
  scale: number
  pixelWidth: number
  pixelHeight: number
  viewportPageX: number
  viewportPageY: number
  viewportWidth: number
  viewportHeight: number
}

interface LayoutMetrics {
  cssVisualViewport?: {
    pageX?: number
    pageY?: number
    clientWidth?: number
    clientHeight?: number
  }
  cssContentSize?: { x?: number; y?: number; width?: number; height?: number }
}

export class DebuggerSessionManager {
  private readonly sessions = new Map<number, DebuggerSessionState>()
  private readonly detachBlocks = new Map<number, DetachBlock>()
  private readonly intentionalDetaches = new Map<number, number>()
  private readonly elements = new Map<string, ElementHandle>()
  private readonly snapshots = new Map<string, SnapshotCache>()
  private nextSnapshotSequence = 0
  private sessionLock: Promise<void> = Promise.resolve()

  private readonly onDebuggerDetach = (source: chrome.debugger.Debuggee, reason: string) => {
    const childSessionId = (source as chrome.debugger.Debuggee & { sessionId?: string }).sessionId
    if (source.tabId === undefined || childSessionId) return
    const tabId = source.tabId
    const intentionalUntil = this.intentionalDetaches.get(tabId) ?? 0
    this.intentionalDetaches.delete(tabId)
    if (intentionalUntil > Date.now()) return
    this.cleanupTab(tabId)
    const busy = reason === 'replaced_with_devtools'
    this.detachBlocks.set(tabId, {
      code: busy ? 'DEBUGGER_BUSY' : 'DEBUGGER_DETACHED',
      reason,
      expiresAt: Date.now() + DETACH_BLOCK_TTL_MS,
    })
  }

  private readonly onTabRemoved = (tabId: number) => {
    this.detachBlocks.delete(tabId)
    this.intentionalDetaches.delete(tabId)
    this.cleanupTab(tabId)
  }

  constructor(private readonly artifacts: ArtifactStore) {
    chrome.debugger.onDetach.addListener(this.onDebuggerDetach)
    chrome.tabs.onRemoved.addListener(this.onTabRemoved)
  }

  async snapshot(
    tabId: number,
    page: PageIdentity,
    input: PageSnapshotInput,
  ): Promise<PageSnapshotOutput> {
    return this.withSession(tabId, async session => {
      const now = Date.now()
      this.cleanupExpired(now)
      this.cleanupForPage(tabId, page)

      let snapshotId: string
      let cache: SnapshotCache
      let offset = 0
      if (input.cursor) {
        const cursor = decodeCursor(input.cursor)
        const stored = this.snapshots.get(cursor.snapshotId)
        if (
          !stored ||
          stored.expiresAt <= now ||
          stored.tabId !== tabId ||
          stored.page.documentId !== page.documentId ||
          stored.page.revision !== page.revision ||
          stored.debuggerSessionId !== session.debuggerSessionId ||
          cursor.offset < 0 ||
          cursor.offset >= stored.nodes.length
        ) {
          if (stored) this.removeSnapshot(cursor.snapshotId)
          throw new BrowserAgentError('CURSOR_EXPIRED', 'Snapshot cursor expired', {
            retryable: true,
          })
        }
        snapshotId = cursor.snapshotId
        cache = stored
        offset = cursor.offset
      } else {
        const format = input.format ?? 'accessibility'
        // The accessibility tree is always the source of the returned elements
        // and their elementRefs — it carries the role/name/state semantics and
        // the backendDOMNodeId needed to later resolve and interact with each
        // node. DOMSnapshot lacks that, so 'dom' format needs both trees.
        const axTree = await this.send(session, 'Accessibility.getFullAXTree')
        // The stored artifact preserves the raw payload for the *requested*
        // format. 'accessibility' reuses the tree already fetched above (no
        // second call); 'dom' additionally captures a DOMSnapshot.
        const artifactData =
          format === 'accessibility'
            ? axTree
            : await this.send(session, 'DOMSnapshot.captureSnapshot', {
                computedStyles: [],
                includeDOMRects: true,
                includePaintOrder: true,
              })
        snapshotId = crypto.randomUUID()
        const capturedAtMs = Date.now()
        const record = await this.artifacts.put({
          type: format === 'accessibility' ? 'accessibility_tree' : 'dom_snapshot',
          mimeType: 'application/json',
          data: JSON.stringify(artifactData),
          metadata: {
            tabId,
            documentId: page.documentId,
            revision: page.revision,
            debuggerSessionId: session.debuggerSessionId,
            snapshotId,
            format,
          },
        })
        const nodes = ((axTree as { nodes?: RawAxNode[] }).nodes ?? []).filter(
          node => input.includeHidden || !node.ignored,
        )
        cache = {
          tabId,
          page: { ...page },
          debuggerSessionId: session.debuggerSessionId,
          format,
          artifact: this.artifacts.toRef(record),
          nodes,
          elementRefs: nodes.map(() => `element:${crypto.randomUUID()}`),
          capturedAt: new Date(capturedAtMs).toISOString(),
          sequence: this.nextSnapshotSequence++,
          expiresAt: capturedAtMs + SNAPSHOT_TTL_MS,
        }
        this.snapshots.set(snapshotId, cache)
        this.enforceSnapshotRetention(cache)
      }

      const limit = input.maxElements ?? 500
      const selectedNodes = cache.nodes.slice(offset, offset + limit)
      const elements: ElementSnapshot[] = await Promise.all(
        selectedNodes.map(async (node, index) => {
          const elementRef = cache.elementRefs[offset + index]
          const bounds = node.backendDOMNodeId
            ? await this.bounds(session, node.backendDOMNodeId)
            : undefined
          this.elements.set(elementRef, {
            tabId,
            documentId: page.documentId,
            revision: page.revision,
            debuggerSessionId: session.debuggerSessionId,
            snapshotId,
            expiresAt: cache.expiresAt,
            ...(node.frameId ? { frameId: node.frameId } : {}),
            ...(node.backendDOMNodeId ? { backendNodeId: node.backendDOMNodeId } : {}),
            ...(bounds ? { bounds } : {}),
          })
          return {
            elementRef,
            ...(node.role?.value ? { role: String(node.role.value) } : {}),
            ...(node.name?.value ? { name: String(node.name.value) } : {}),
            ...(node.description?.value ? { description: String(node.description.value) } : {}),
            ...(node.value?.value ? { value: String(node.value.value) } : {}),
            ...(bounds ? { bounds } : {}),
            ...this.axStates(node),
          }
        }),
      )
      const nextOffset = offset + selectedNodes.length
      const truncated = nextOffset < cache.nodes.length
      return {
        page,
        snapshotId,
        format: cache.format,
        artifact: cache.artifact,
        elements,
        capturedAt: cache.capturedAt,
        truncated,
        ...(truncated ? { nextCursor: encodeCursor({ snapshotId, offset: nextOffset }) } : {}),
      }
    })
  }

  async screenshot(
    tabId: number,
    page: PageIdentity,
    input: PageScreenshotInput,
  ): Promise<PageScreenshotOutput> {
    return this.withSession(tabId, async session => {
      this.cleanupExpired()
      this.cleanupForPage(tabId, page)
      if (input.fullPage && input.clip) {
        throw new BrowserAgentError(
          'INVALID_ARGUMENT',
          'fullPage and clip screenshot modes are mutually exclusive',
        )
      }
      const metrics = (await this.send(session, 'Page.getLayoutMetrics')) as LayoutMetrics
      const viewport = metrics.cssVisualViewport ?? {}
      const content = metrics.cssContentSize ?? {}
      const viewportPageX = viewport.pageX ?? 0
      const viewportPageY = viewport.pageY ?? 0
      const viewportWidth = Math.max(1, viewport.clientWidth ?? 1)
      const viewportHeight = Math.max(1, viewport.clientHeight ?? 1)
      const fullPage = input.fullPage === true
      const clip = input.clip
        ? { ...input.clip, scale: input.clip.scale ?? 1 }
        : fullPage
          ? {
              x: content.x ?? 0,
              y: content.y ?? 0,
              width: Math.max(1, content.width ?? viewportWidth),
              height: Math.max(1, content.height ?? viewportHeight),
              scale: 1,
            }
          : {
              x: viewportPageX,
              y: viewportPageY,
              width: viewportWidth,
              height: viewportHeight,
              scale: 1,
            }
      const params: Record<string, unknown> = {
        format: input.format ?? 'png',
        fromSurface: true,
        captureBeyondViewport: fullPage || input.clip !== undefined,
        clip,
      }
      if (input.format === 'jpeg' && input.quality !== undefined) params.quality = input.quality
      const result = (await this.send(session, 'Page.captureScreenshot', params)) as {
        data?: string
      }
      if (!result.data) {
        throw new BrowserAgentError('INTERNAL', 'Chrome returned an empty screenshot')
      }
      const capturedAt = Date.now()
      const pixelWidth = Math.max(1, Math.round(clip.width * clip.scale))
      const pixelHeight = Math.max(1, Math.round(clip.height * clip.scale))
      const record = await this.artifacts.put({
        type: 'screenshot',
        mimeType: input.format === 'jpeg' ? 'image/jpeg' : 'image/png',
        data: result.data,
        metadata: {
          tabId,
          documentId: page.documentId,
          revision: page.revision,
          debuggerSessionId: session.debuggerSessionId,
          capturedAt,
          fullPage,
          clipX: clip.x,
          clipY: clip.y,
          scale: clip.scale,
          pixelWidth,
          pixelHeight,
          viewportPageX,
          viewportPageY,
          viewportWidth,
          viewportHeight,
        },
      })
      return {
        page,
        screenshotId: record.id,
        artifact: this.artifacts.toRef(record),
        // The bytes travel with the response so the tool can put them straight
        // into its image output part; the stored record stays for later reads.
        data: record.data,
        width: pixelWidth,
        height: pixelHeight,
        capturedAt: new Date(capturedAt).toISOString(),
      }
    })
  }

  async interact(
    tabId: number,
    page: PageIdentity,
    input: PageInteractInput,
  ): Promise<PageInteractOutput> {
    return this.withSession(tabId, async session => {
      this.cleanupExpired()
      this.cleanupForPage(tabId, page)
      const ref = 'elementRef' in input ? input.elementRef : undefined
      const handle = ref ? this.resolveElement(ref, session, page) : undefined

      if (input.action === 'click' || input.action === 'hover') {
        const point =
          'screenshotId' in input
            ? await this.screenshotPoint(input.screenshotId, input.x, input.y, session, page)
            : await this.elementCenter(session, handle!)
        if (input.action === 'click') {
          const button = input.button ?? 'left'
          const count = input.clickCount ?? 1
          await this.send(session, 'Input.dispatchMouseEvent', {
            type: 'mousePressed',
            ...point,
            button,
            clickCount: count,
          })
          await this.send(session, 'Input.dispatchMouseEvent', {
            type: 'mouseReleased',
            ...point,
            button,
            clickCount: count,
          })
        } else {
          await this.send(session, 'Input.dispatchMouseEvent', {
            type: 'mouseMoved',
            ...point,
          })
        }
        return {
          page,
          action: input.action,
          changed: input.action === 'click',
          ...(ref ? { elementRef: ref } : {}),
          ...('screenshotId' in input ? { screenshotId: input.screenshotId } : {}),
        }
      }
      if (input.action === 'type') {
        await this.focus(session, handle!)
        if (input.clear) await this.clearElement(session, handle!)
        await this.send(session, 'Input.insertText', { text: input.text })
        if (input.submit) await this.key(session, 'Enter', 'Enter')
        return {
          page,
          action: 'type',
          changed: true,
          elementRef: input.elementRef,
          value: input.text,
        }
      }
      if (input.action === 'press_key') {
        if (handle) await this.focus(session, handle)
        await this.key(session, input.key, input.code ?? input.key, input.modifiers)
        return {
          page,
          action: 'press_key',
          changed: true,
          ...(input.elementRef ? { elementRef: input.elementRef } : {}),
        }
      }
      if (input.action === 'scroll') {
        const point = handle ? await this.elementCenter(session, handle) : { x: 0, y: 0 }
        await this.send(session, 'Input.dispatchMouseEvent', {
          type: 'mouseWheel',
          ...point,
          deltaX: input.deltaX ?? 0,
          deltaY: input.deltaY ?? 500,
        })
        return {
          page,
          action: 'scroll',
          changed: true,
          ...(input.elementRef ? { elementRef: input.elementRef } : {}),
        }
      }
      if (input.action === 'select') {
        await this.focus(session, handle!)
        const objectId = await this.objectId(session, handle!)
        try {
          const selected = await this.send(session, 'Runtime.callFunctionOn', {
            objectId,
            functionDeclaration:
              "function(values) { if (!(this instanceof HTMLSelectElement)) return false; for (const option of this.options) option.selected = values.includes(option.value); this.dispatchEvent(new Event('input', { bubbles: true })); this.dispatchEvent(new Event('change', { bubbles: true })); return true }",
            arguments: [{ value: input.values }],
            returnByValue: true,
          })
          if (!(selected as { result?: { value?: boolean } }).result?.value) {
            throw new BrowserAgentError(
              'INTERACTION_FAILED',
              'Target element is not a select control',
            )
          }
        } finally {
          await this.releaseObject(session, objectId)
        }
        return {
          page,
          action: 'select',
          changed: true,
          elementRef: input.elementRef,
          value: input.values,
        }
      }
      throw new BrowserAgentError('INTERACTION_FAILED', 'Unsupported interaction')
    })
  }

  async wait(tabId: number, page: PageIdentity, input: PageWaitInput): Promise<PageWaitOutput> {
    if (input.condition === 'element' || input.condition === 'network_idle') {
      return this.withSession(tabId, session => this.waitForCondition(tabId, page, input, session))
    }
    return this.waitForCondition(tabId, page, input)
  }

  async controlMedia(
    tabId: number,
    page: PageIdentity,
    input: MediaControlInput,
  ): Promise<MediaControlOutput> {
    const action = input.action
    const result = await chrome.scripting.executeScript({
      target: { tabId },
      args: [input],
      func: (command: MediaControlInput) => {
        const media = document.querySelector('video,audio') as HTMLMediaElement | null
        if (!media) throw new Error('No media element')
        switch (command.action) {
          case 'play':
            void media.play()
            break
          case 'pause':
            media.pause()
            break
          case 'seek':
            media.currentTime = command.timeMs / 1000
            break
          case 'set_volume':
            media.volume = command.volume
            break
          case 'mute':
            media.muted = true
            break
          case 'unmute':
            media.muted = false
            break
          case 'set_playback_rate':
            media.playbackRate = command.playbackRate
            break
        }
        return {
          paused: media.paused,
          currentTimeMs: media.currentTime * 1000,
          durationMs: Number.isFinite(media.duration) ? media.duration * 1000 : undefined,
          volume: media.volume,
          muted: media.muted,
          playbackRate: media.playbackRate,
        }
      },
    })
    const state = result[0]?.result
    if (!state) throw new BrowserAgentError('INTERACTION_FAILED', 'Unable to control media')
    return { page, action, state }
  }

  async detach(tabId: number): Promise<void> {
    await this.withSessionLock(async () => {
      await this.releaseSession(tabId)
    })
  }

  async dispose(): Promise<void> {
    chrome.debugger.onDetach.removeListener(this.onDebuggerDetach)
    chrome.tabs.onRemoved.removeListener(this.onTabRemoved)
    await Promise.all([...this.sessions.keys()].map(tabId => this.detach(tabId)))
  }

  private async waitForCondition(
    tabId: number,
    page: PageIdentity,
    input: PageWaitInput,
    session?: DebuggerSessionState,
  ): Promise<PageWaitOutput> {
    const started = Date.now()
    const timeout = input.timeoutMs ?? 10_000
    let satisfied = false
    if (input.condition === 'time') {
      await new Promise(resolve => setTimeout(resolve, input.delayMs))
      satisfied = true
    } else if (input.condition === 'network_idle') {
      satisfied = await this.waitForNetworkIdle(session!, input.idleMs ?? 500, timeout)
    } else {
      while (Date.now() - started < timeout) {
        if (input.condition === 'url') {
          const url = (await chrome.tabs.get(tabId)).url ?? ''
          try {
            satisfied = new RegExp(input.urlPattern).test(url)
          } catch {
            satisfied = url.includes(input.urlPattern)
          }
        }
        if (input.condition === 'element') {
          satisfied = await this.elementState(session!, page, input.elementRef, input.state)
        }
        if (input.condition === 'text') {
          const result = await chrome.scripting.executeScript({
            target: { tabId },
            func: (text: string, present: boolean) =>
              document.body?.innerText.includes(text) === present,
            args: [input.text, input.state !== 'absent'],
          })
          satisfied = !!result[0]?.result
        }
        if (satisfied) break
        await new Promise(resolve => setTimeout(resolve, 100))
      }
    }
    return {
      page,
      condition: input.condition,
      satisfied,
      elapsedMs: Date.now() - started,
    }
  }

  /**
   * Resolve true once no network request has been in flight for `idleMs`,
   * or false if `timeoutMs` elapses first. Enables the Network domain on the
   * session and tracks in-flight requests via CDP lifecycle events. Only
   * requests started after Network.enable are counted; the in-flight counter
   * is floored at zero to tolerate completions of pre-existing requests.
   */
  private waitForNetworkIdle(
    session: DebuggerSessionState,
    idleMs: number,
    timeoutMs: number,
  ): Promise<boolean> {
    return new Promise<boolean>((resolve, reject) => {
      let inFlight = 0
      let idleTimer: ReturnType<typeof setTimeout> | undefined
      let settled = false

      const cleanup = () => {
        if (idleTimer !== undefined) clearTimeout(idleTimer)
        clearTimeout(timeoutTimer)
        chrome.debugger.onEvent.removeListener(onEvent)
        // Best-effort; the session may already be detached.
        void this.send(session, 'Network.disable').catch(() => undefined)
      }
      const settle = (value: boolean) => {
        if (settled) return
        settled = true
        cleanup()
        resolve(value)
      }
      const armIdle = () => {
        if (idleTimer !== undefined) clearTimeout(idleTimer)
        idleTimer = setTimeout(() => settle(true), idleMs)
      }

      const onEvent: Parameters<typeof chrome.debugger.onEvent.addListener>[0] = (
        source,
        method,
      ) => {
        const childSessionId = (source as chrome.debugger.Debuggee & { sessionId?: string })
          .sessionId
        if (source.tabId !== session.tabId || childSessionId) return
        if (method === 'Network.requestWillBeSent') {
          inFlight++
          if (idleTimer !== undefined) {
            clearTimeout(idleTimer)
            idleTimer = undefined
          }
        } else if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') {
          inFlight = Math.max(0, inFlight - 1)
          if (inFlight === 0) armIdle()
        }
      }

      chrome.debugger.onEvent.addListener(onEvent)
      const timeoutTimer = setTimeout(() => settle(false), timeoutMs)
      this.send(session, 'Network.enable')
        .then(() => armIdle())
        .catch(error => {
          if (settled) return
          settled = true
          cleanup()
          reject(error)
        })
    })
  }

  private resolveElement(
    elementRef: string,
    session: DebuggerSessionState,
    page: PageIdentity,
  ): ElementHandle {
    const handle = this.elements.get(elementRef)
    if (!handle || handle.expiresAt <= Date.now()) {
      this.elements.delete(elementRef)
      throw new BrowserAgentError(
        'ELEMENT_NOT_FOUND',
        `Unknown or expired elementRef ${elementRef}`,
        {
          retryable: true,
        },
      )
    }
    const snapshot = this.snapshots.get(handle.snapshotId)
    if (!snapshot || snapshot.expiresAt <= Date.now()) {
      this.elements.delete(elementRef)
      throw new BrowserAgentError('ELEMENT_NOT_FOUND', 'The element snapshot has expired', {
        retryable: true,
      })
    }
    if (
      handle.tabId !== session.tabId ||
      handle.documentId !== page.documentId ||
      handle.revision !== page.revision ||
      handle.debuggerSessionId !== session.debuggerSessionId ||
      snapshot.debuggerSessionId !== session.debuggerSessionId
    ) {
      throw new BrowserAgentError('PAGE_CHANGED', 'The element belongs to an older page snapshot', {
        retryable: true,
      })
    }
    return handle
  }

  private async focus(session: DebuggerSessionState, handle: ElementHandle): Promise<void> {
    if (!handle.backendNodeId) {
      throw new BrowserAgentError('ELEMENT_NOT_FOUND', 'Element has no debugger node')
    }
    await this.send(session, 'DOM.focus', { backendNodeId: handle.backendNodeId })
  }

  private async clearElement(session: DebuggerSessionState, handle: ElementHandle): Promise<void> {
    const objectId = await this.objectId(session, handle)
    try {
      await this.send(session, 'Runtime.callFunctionOn', {
        objectId,
        functionDeclaration:
          "function() { if ('value' in this) this.value = ''; else this.textContent = ''; this.dispatchEvent(new Event('input', { bubbles: true })); }",
      })
    } finally {
      await this.releaseObject(session, objectId)
    }
  }

  private async objectId(session: DebuggerSessionState, handle: ElementHandle): Promise<string> {
    if (!handle.backendNodeId) {
      throw new BrowserAgentError('ELEMENT_NOT_FOUND', 'Element has no debugger node')
    }
    const resolved = (await this.send(session, 'DOM.resolveNode', {
      backendNodeId: handle.backendNodeId,
    })) as { object?: { objectId?: string } }
    if (!resolved.object?.objectId) {
      throw new BrowserAgentError('ELEMENT_NOT_FOUND', 'Unable to resolve element', {
        retryable: true,
      })
    }
    return resolved.object.objectId
  }

  private async releaseObject(session: DebuggerSessionState, objectId: string): Promise<void> {
    await this.send(session, 'Runtime.releaseObject', { objectId }).catch(() => undefined)
  }

  private async elementCenter(
    session: DebuggerSessionState,
    handle: ElementHandle,
  ): Promise<{ x: number; y: number }> {
    if (!handle.backendNodeId) {
      throw new BrowserAgentError('ELEMENT_NOT_FOUND', 'Element has no debugger node')
    }
    const bounds = await this.bounds(session, handle.backendNodeId)
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) {
      throw new BrowserAgentError('ELEMENT_NOT_FOUND', 'Element has no current layout bounds', {
        retryable: true,
      })
    }
    handle.bounds = bounds
    const metrics = (await this.send(session, 'Page.getLayoutMetrics')) as LayoutMetrics
    const viewport = metrics.cssVisualViewport ?? {}
    const point = {
      x: bounds.x + bounds.width / 2 - (viewport.pageX ?? 0),
      y: bounds.y + bounds.height / 2 - (viewport.pageY ?? 0),
    }
    const viewportWidth = viewport.clientWidth ?? 1
    const viewportHeight = viewport.clientHeight ?? 1
    if (point.x < 0 || point.y < 0 || point.x >= viewportWidth || point.y >= viewportHeight) {
      throw new BrowserAgentError('ELEMENT_NOT_FOUND', 'Element is outside the current viewport', {
        retryable: true,
      })
    }
    return point
  }

  private async bounds(
    session: DebuggerSessionState,
    backendNodeId: number,
  ): Promise<ElementHandle['bounds']> {
    try {
      const result = (await this.send(session, 'DOM.getBoxModel', { backendNodeId })) as {
        model?: { border?: number[]; content?: number[] }
      }
      const quad = result.model?.border ?? result.model?.content
      if (!quad || quad.length < 8) return undefined
      const xs = [quad[0], quad[2], quad[4], quad[6]]
      const ys = [quad[1], quad[3], quad[5], quad[7]]
      const x = Math.min(...xs)
      const y = Math.min(...ys)
      return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
    } catch (error) {
      if (error instanceof BrowserAgentError && error.code === 'ELEMENT_NOT_FOUND') return undefined
      throw error
    }
  }

  private axStates(node: RawAxNode): Partial<ElementSnapshot> {
    const property = (name: string) =>
      node.properties?.find(item => item.name === name)?.value?.value
    const boolean = (name: string) => {
      const value = property(name)
      return typeof value === 'boolean' ? value : undefined
    }
    return {
      ...(boolean('disabled') === undefined ? {} : { disabled: boolean('disabled') }),
      ...(boolean('focused') === undefined ? {} : { focused: boolean('focused') }),
      ...(boolean('selected') === undefined ? {} : { selected: boolean('selected') }),
      ...(boolean('checked') === undefined ? {} : { checked: boolean('checked') }),
    }
  }

  private async screenshotPoint(
    screenshotId: string,
    x: number,
    y: number,
    session: DebuggerSessionState,
    page: PageIdentity,
  ): Promise<{ x: number; y: number }> {
    const guard = await this.assertScreenshot(screenshotId, session, page)
    if (x < 0 || y < 0 || x >= guard.pixelWidth || y >= guard.pixelHeight) {
      throw new BrowserAgentError(
        'INVALID_ARGUMENT',
        'Screenshot coordinates are outside the captured image',
      )
    }
    const pageX = guard.clipX + x / guard.scale
    const pageY = guard.clipY + y / guard.scale
    const viewportX = pageX - guard.viewportPageX
    const viewportY = pageY - guard.viewportPageY
    if (
      viewportX < 0 ||
      viewportY < 0 ||
      viewportX >= guard.viewportWidth ||
      viewportY >= guard.viewportHeight
    ) {
      throw new BrowserAgentError(
        'INVALID_ARGUMENT',
        'Screenshot coordinates are outside the current viewport',
      )
    }
    return { x: viewportX, y: viewportY }
  }

  private async assertScreenshot(
    screenshotId: string,
    session: DebuggerSessionState,
    page: PageIdentity,
  ): Promise<ScreenshotGuard> {
    const artifact = await this.artifacts.get(screenshotId)
    if (!artifact || artifact.type !== 'screenshot') {
      throw new BrowserAgentError('ARTIFACT_NOT_FOUND', 'Screenshot guard is invalid or expired')
    }
    const metadata = artifact.metadata
    const guard = this.parseScreenshotGuard(metadata)
    if (!guard) {
      throw new BrowserAgentError('ARTIFACT_NOT_FOUND', 'Screenshot has no coordinate guard')
    }
    if (
      guard.tabId !== session.tabId ||
      guard.documentId !== page.documentId ||
      guard.revision !== page.revision ||
      guard.debuggerSessionId !== session.debuggerSessionId
    ) {
      throw new BrowserAgentError('PAGE_CHANGED', 'Screenshot belongs to an older page state', {
        retryable: true,
      })
    }
    if (guard.capturedAt + SCREENSHOT_GUARD_TTL_MS <= Date.now()) {
      throw new BrowserAgentError('ARTIFACT_NOT_FOUND', 'Screenshot coordinate guard expired', {
        retryable: true,
      })
    }
    if (guard.fullPage) {
      throw new BrowserAgentError(
        'INVALID_ARGUMENT',
        'Full-page screenshots cannot be used as a coordinate interaction basis',
      )
    }
    const metrics = (await this.send(session, 'Page.getLayoutMetrics')) as LayoutMetrics
    const viewport = metrics.cssVisualViewport ?? {}
    if (
      !this.nearlyEqual(viewport.pageX ?? 0, guard.viewportPageX) ||
      !this.nearlyEqual(viewport.pageY ?? 0, guard.viewportPageY) ||
      !this.nearlyEqual(viewport.clientWidth ?? 1, guard.viewportWidth) ||
      !this.nearlyEqual(viewport.clientHeight ?? 1, guard.viewportHeight)
    ) {
      throw new BrowserAgentError(
        'PAGE_CHANGED',
        'Viewport changed after the screenshot was captured',
        { retryable: true },
      )
    }
    return guard
  }

  private parseScreenshotGuard(metadata?: Record<string, unknown>): ScreenshotGuard | undefined {
    if (!metadata) return undefined
    const numbers = [
      'tabId',
      'revision',
      'capturedAt',
      'clipX',
      'clipY',
      'scale',
      'pixelWidth',
      'pixelHeight',
      'viewportPageX',
      'viewportPageY',
      'viewportWidth',
      'viewportHeight',
    ] as const
    if (numbers.some(key => typeof metadata[key] !== 'number')) return undefined
    if (
      typeof metadata.documentId !== 'string' ||
      typeof metadata.debuggerSessionId !== 'string' ||
      typeof metadata.fullPage !== 'boolean'
    ) {
      return undefined
    }
    return metadata as unknown as ScreenshotGuard
  }

  private async elementState(
    session: DebuggerSessionState,
    page: PageIdentity,
    elementRef: string,
    state: 'attached' | 'visible' | 'hidden' | 'enabled' | 'disabled',
  ): Promise<boolean> {
    const handle = this.resolveElement(elementRef, session, page)
    let objectId: string | undefined
    try {
      objectId = await this.objectId(session, handle)
      if (state === 'attached') return true
      const result = (await this.send(session, 'Runtime.callFunctionOn', {
        objectId,
        functionDeclaration:
          "function() { const r=this.getBoundingClientRect(); return { visible: r.width > 0 && r.height > 0 && getComputedStyle(this).visibility !== 'hidden', disabled: !!this.disabled || this.getAttribute('aria-disabled') === 'true' }; }",
        returnByValue: true,
      })) as { result?: { value?: { visible?: boolean; disabled?: boolean } } }
      const value = result.result?.value
      if (state === 'visible') return !!value?.visible
      if (state === 'hidden') return !value?.visible
      if (state === 'disabled') return !!value?.disabled
      return !value?.disabled
    } catch (error) {
      if (error instanceof BrowserAgentError && error.code === 'ELEMENT_NOT_FOUND') {
        this.elements.delete(elementRef)
        return state === 'hidden'
      }
      throw error
    } finally {
      if (objectId) await this.releaseObject(session, objectId)
    }
  }

  private async key(
    session: DebuggerSessionState,
    key: string,
    code: string,
    modifiers: string[] = [],
  ): Promise<void> {
    const bits = modifiers.reduce(
      (value, modifier) => value | ({ Alt: 1, Control: 2, Meta: 4, Shift: 8 }[modifier] ?? 0),
      0,
    )
    await this.send(session, 'Input.dispatchKeyEvent', {
      type: 'keyDown',
      key,
      code,
      modifiers: bits,
    })
    await this.send(session, 'Input.dispatchKeyEvent', {
      type: 'keyUp',
      key,
      code,
      modifiers: bits,
    })
  }

  private async withSession<T>(
    tabId: number,
    operation: (session: DebuggerSessionState) => Promise<T>,
  ): Promise<T> {
    const session = await this.withSessionLock(async () => {
      const acquired = await this.ensureSessionLocked(tabId)
      acquired.activeCalls++
      acquired.lastUsedAt = Date.now()
      return acquired
    })
    try {
      return await operation(session)
    } finally {
      session.activeCalls = Math.max(0, session.activeCalls - 1)
      session.lastUsedAt = Date.now()
    }
  }

  private async ensureSessionLocked(tabId: number): Promise<DebuggerSessionState> {
    const current = this.sessions.get(tabId)
    if (current) return current
    this.cleanupExpired()
    const block = this.detachBlocks.get(tabId)
    if (block && block.expiresAt > Date.now()) {
      throw new BrowserAgentError(
        block.code,
        block.code === 'DEBUGGER_BUSY'
          ? 'Chrome DevTools is using this tab debugger target'
          : 'The tab debugger was detached by Chrome or the user',
        { retryable: true, details: { tabId, reason: block.reason } },
      )
    }
    while (this.sessions.size >= MAX_ATTACHED_TABS) {
      const candidate = [...this.sessions.values()]
        .filter(session => session.activeCalls === 0)
        .sort((left, right) => left.lastUsedAt - right.lastUsedAt)[0]
      if (!candidate) {
        throw new BrowserAgentError(
          'DEBUGGER_UNAVAILABLE',
          `The debugger session limit of ${MAX_ATTACHED_TABS} tabs is in use`,
          { retryable: true, details: { maxAttachedTabs: MAX_ATTACHED_TABS } },
        )
      }
      await this.releaseSession(candidate.tabId)
    }
    try {
      await chrome.debugger.attach({ tabId }, '1.3')
    } catch (error) {
      const mapped = this.mapDebuggerError(error, 'attach')
      if (mapped.code === 'DEBUGGER_BUSY' || mapped.code === 'DEBUGGER_DETACHED') {
        this.detachBlocks.set(tabId, {
          code: mapped.code,
          reason: mapped.message,
          expiresAt: Date.now() + DETACH_BLOCK_TTL_MS,
        })
      }
      throw mapped
    }
    const now = Date.now()
    const session: DebuggerSessionState = {
      tabId,
      debuggerSessionId: crypto.randomUUID(),
      attachedAt: now,
      lastUsedAt: now,
      activeCalls: 0,
    }
    this.sessions.set(tabId, session)
    this.detachBlocks.delete(tabId)
    return session
  }

  private async send(
    session: DebuggerSessionState,
    method: string,
    params?: Record<string, unknown>,
  ): Promise<unknown> {
    if (this.sessions.get(session.tabId)?.debuggerSessionId !== session.debuggerSessionId) {
      throw new BrowserAgentError('DEBUGGER_DETACHED', 'Debugger session is no longer attached', {
        retryable: true,
      })
    }
    session.lastUsedAt = Date.now()
    try {
      return (await chrome.debugger.sendCommand({ tabId: session.tabId }, method, params)) ?? {}
    } catch (error) {
      const mapped = this.mapDebuggerError(error, method)
      if (mapped.code === 'DEBUGGER_BUSY' || mapped.code === 'DEBUGGER_DETACHED') {
        this.cleanupTab(session.tabId)
        this.detachBlocks.set(session.tabId, {
          code: mapped.code,
          reason: mapped.message,
          expiresAt: Date.now() + DETACH_BLOCK_TTL_MS,
        })
      }
      throw mapped
    }
  }

  private mapDebuggerError(error: unknown, operation: string): BrowserAgentError {
    if (error instanceof BrowserAgentError) return error
    const message = error instanceof Error ? error.message : String(error)
    if (/could not find node|no node with given id|node.+does not exist/i.test(message)) {
      return new BrowserAgentError('ELEMENT_NOT_FOUND', 'The page element no longer exists', {
        retryable: true,
        cause: error,
      })
    }
    if (
      /another debugger|already attached|replaced with devtools|devtools.+attached/i.test(message)
    ) {
      return new BrowserAgentError(
        'DEBUGGER_BUSY',
        'Chrome DevTools is using this debugger target',
        {
          retryable: true,
          details: { operation },
          cause: error,
        },
      )
    }
    if (
      /not attached|detached while|target closed|no tab with given id|no target with given id|session.+not found/i.test(
        message,
      )
    ) {
      return new BrowserAgentError('DEBUGGER_DETACHED', 'The debugger target was detached', {
        retryable: true,
        details: { operation },
        cause: error,
      })
    }
    return new BrowserAgentError(
      'DEBUGGER_UNAVAILABLE',
      `Debugger ${operation} failed: ${message}`,
      {
        retryable: true,
        details: { operation },
        cause: error,
      },
    )
  }

  private async releaseSession(tabId: number): Promise<void> {
    if (!this.sessions.has(tabId)) {
      this.cleanupTab(tabId)
      return
    }
    this.sessions.delete(tabId)
    this.cleanupTabCaches(tabId)
    const intentionalUntil = Date.now() + 5_000
    this.intentionalDetaches.set(tabId, intentionalUntil)
    await chrome.debugger.detach({ tabId }).catch(() => undefined)
    if (this.intentionalDetaches.get(tabId) === intentionalUntil) {
      this.intentionalDetaches.delete(tabId)
    }
  }

  private cleanupTab(tabId: number): void {
    this.sessions.delete(tabId)
    this.cleanupTabCaches(tabId)
  }

  private cleanupTabCaches(tabId: number): void {
    for (const [elementRef, handle] of this.elements) {
      if (handle.tabId === tabId) this.elements.delete(elementRef)
    }
    for (const [snapshotId, snapshot] of this.snapshots) {
      if (snapshot.tabId === tabId) this.removeSnapshot(snapshotId)
    }
  }

  private cleanupForPage(tabId: number, page: PageIdentity): void {
    for (const [elementRef, handle] of this.elements) {
      if (
        handle.tabId === tabId &&
        (handle.documentId !== page.documentId || handle.revision !== page.revision)
      ) {
        this.elements.delete(elementRef)
      }
    }
    for (const [snapshotId, snapshot] of this.snapshots) {
      if (
        snapshot.tabId === tabId &&
        (snapshot.page.documentId !== page.documentId || snapshot.page.revision !== page.revision)
      ) {
        this.removeSnapshot(snapshotId)
      }
    }
  }

  private cleanupExpired(now = Date.now()): void {
    for (const [elementRef, handle] of this.elements) {
      if (handle.expiresAt <= now) this.elements.delete(elementRef)
    }
    for (const [snapshotId, snapshot] of this.snapshots) {
      if (snapshot.expiresAt <= now) this.removeSnapshot(snapshotId)
    }
    for (const [tabId, block] of this.detachBlocks) {
      if (block.expiresAt <= now) this.detachBlocks.delete(tabId)
    }
    for (const [tabId, expiresAt] of this.intentionalDetaches) {
      if (expiresAt <= now) this.intentionalDetaches.delete(tabId)
    }
  }

  private enforceSnapshotRetention(snapshot: SnapshotCache): void {
    const matching = [...this.snapshots.entries()]
      .filter(
        ([, candidate]) =>
          candidate.tabId === snapshot.tabId &&
          candidate.page.documentId === snapshot.page.documentId &&
          candidate.page.revision === snapshot.page.revision,
      )
      .sort((left, right) => right[1].sequence - left[1].sequence)
    for (const [snapshotId] of matching.slice(MAX_SNAPSHOTS_PER_DOCUMENT)) {
      this.removeSnapshot(snapshotId)
    }
  }

  private removeSnapshot(snapshotId: string): void {
    const snapshot = this.snapshots.get(snapshotId)
    if (!snapshot) return
    this.snapshots.delete(snapshotId)
    for (const [elementRef, handle] of this.elements) {
      if (handle.snapshotId === snapshotId) this.elements.delete(elementRef)
    }
    void this.artifacts.delete(snapshot.artifact.artifactId)
  }

  private nearlyEqual(left: number, right: number): boolean {
    return Math.abs(left - right) <= 0.5
  }

  private async withSessionLock<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this.sessionLock
    let release!: () => void
    this.sessionLock = new Promise(resolve => {
      release = resolve
    })
    await previous
    try {
      return await operation()
    } finally {
      release()
    }
  }
}
