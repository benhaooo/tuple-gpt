import { describe, expect, it, vi } from 'vitest'
import { BrowserToolNames, type BrokerInvokeRequest } from '@tuple-gpt/browser-core'
import { ToolRegistry } from '@tuple-gpt/ai-core'
import { createBrowserAgentTools } from './tools'
import type { BrowserAgentGateway } from './types'

function gateway() {
  const invoke = vi.fn(async (request: BrokerInvokeRequest) => {
    if (request.capability === 'page.screenshot') {
      return {
        tabId: request.tabId,
        capability: 'page.screenshot' as const,
        output: {
          page: {
            title: 'Example',
            url: 'https://example.com',
            documentId: 'doc-1',
            revision: 1,
          },
          screenshotId: 'shot-1',
          data: 'aGVsbG8=',
          artifact: {
            artifactId: 'shot-1',
            kind: 'screenshot' as const,
            mimeType: 'image/png',
            byteLength: 12,
            createdAt: new Date().toISOString(),
          },
          width: 800,
          height: 600,
          capturedAt: new Date().toISOString(),
        },
      }
    }
    return {
      tabId: request.tabId,
      capability: request.capability,
      output: {
        page: { title: 'Example', url: 'https://example.com', documentId: 'doc-1', revision: 1 },
        action: 'click',
        changed: true,
      },
    } as never
  })
  const value: BrowserAgentGateway = {
    listTabs: vi.fn(async () => ({ tabs: [], truncated: false })),
    describePage: vi.fn(async () => ({
      runtimeVersion: 1 as const,
      page: { title: 'Example', url: 'https://example.com', documentId: 'doc-1', revision: 1 },
      capabilities: [],
    })),
    invoke,
  }
  return { value, invoke }
}

const context = (resolution?: { type: 'approve'; toolCallId: string; interactionId: string }) => ({
  toolCallId: 'call-1',
  bindingId: 'browser.browser_interact',
  signal: new AbortController().signal,
  attempt: 1,
  modelCapabilities: { inputModalities: ['text', 'image'] },
  resolution,
})

describe('browser tool provider', () => {
  it('always exposes the fixed browser tool catalog', () => {
    const tools = createBrowserAgentTools(gateway().value)
    expect(tools.map(tool => tool.spec.name)).toEqual([...BrowserToolNames])
    expect(() => new ToolRegistry(tools)).not.toThrow()
  })

  it('uses the central validator for TypeBox-authored browser schemas', () => {
    const registry = new ToolRegistry(createBrowserAgentTools(gateway().value))
    const validator = registry.getByName('browser_manage_tab')?.inputValidator
    expect(validator?.validate({ action: 'close', tabId: 3 }).success).toBe(true)
    expect(validator?.validate({ action: 'close', tabId: -1 }).success).toBe(false)
    expect(
      validator?.validate({ action: 'navigate', tabId: 3, url: 'https://example.com' }).success,
    ).toBe(true)
  })

  it('pauses an unclassified click before invoking page.interact', async () => {
    const mock = gateway()
    const tool = createBrowserAgentTools(mock.value).find(
      candidate => candidate.spec.name === 'browser_interact',
    )!
    const result = await tool.execute({ tabId: 3, action: 'click', elementRef: 'el-1' }, context())
    expect(result.type).toBe('interaction')
    expect(mock.invoke).not.toHaveBeenCalledWith(
      expect.objectContaining({ capability: 'page.interact' }),
      expect.anything(),
    )
  })

  it('executes the original click after approval', async () => {
    const mock = gateway()
    const tool = createBrowserAgentTools(mock.value).find(
      candidate => candidate.spec.name === 'browser_interact',
    )!
    const result = await tool.execute(
      { tabId: 3, action: 'click', elementRef: 'el-1' },
      context({ type: 'approve', toolCallId: 'call-1', interactionId: 'interaction-1' }),
    )
    expect(result.type).toBe('completed')
    expect(mock.invoke).toHaveBeenCalledWith(
      expect.objectContaining({ tabId: 3, capability: 'page.interact' }),
      expect.any(AbortSignal),
    )
  })

  it('returns a typed image part only for a vision-capable model', async () => {
    const mock = gateway()
    const tool = createBrowserAgentTools(mock.value).find(
      candidate => candidate.spec.name === 'browser_screenshot',
    )!
    const unsupported = await tool.execute(
      { tabId: 3 },
      { ...context(), modelCapabilities: { inputModalities: ['text'] } },
    )
    expect(unsupported).toMatchObject({
      type: 'failed',
      error: { code: 'MODEL_VISION_UNAVAILABLE' },
    })

    const supported = await tool.execute({ tabId: 3 }, context())
    expect(supported).toMatchObject({
      type: 'completed',
      output: {
        parts: [
          { type: 'text' },
          {
            type: 'image',
            mimeType: 'image/png',
            data: 'aGVsbG8=',
            uri: 'artifact://shot-1',
          },
        ],
      },
    })
    // The base64 payload travels only in the image part, never in the text half.
    const parts = (supported as { output: { parts: { type: string; text?: string }[] } }).output
      .parts
    expect(parts[0].text).not.toContain('aGVsbG8=')
  })
})
