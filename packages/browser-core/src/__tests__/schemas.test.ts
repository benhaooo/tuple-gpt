import { describe, expect, it } from 'vitest'
import {
  AgentResourceSchema,
  BackgroundRpcRequestSchema,
  BrowserInteractInputSchema,
  BrowserScreenshotInputSchema,
  BrowserToolNames,
  BrowserToolSchemas,
  BrowserGetVideoTranscriptInputSchema,
  BrowserListTabsInputSchema,
  BrowserReadPageInputSchema,
  BrowserControlVideoInputSchema,
  BrowserManageTabInputSchema,
  ContentRpcRequestSchema,
  assertSchema,
  createRpcRequest,
  validateSchema,
} from '..'

describe('browser-core schemas', () => {
  it('validates bounded browser tool inputs', () => {
    expect(validateSchema(BrowserListTabsInputSchema, {}).success).toBe(true)
    expect(validateSchema(BrowserListTabsInputSchema, { scope: 'active' }).success).toBe(true)
    expect(
      validateSchema(BrowserReadPageInputSchema, {
        tabId: 4,
        mode: 'article',
        maxChars: 8000,
      }).success,
    ).toBe(true)
    expect(
      validateSchema(BrowserReadPageInputSchema, {
        tabId: 4,
        frameId: 2,
        maxChars: 32000,
      }).success,
    ).toBe(true)
    expect(
      validateSchema(BrowserReadPageInputSchema, {
        tabId: 4,
        maxChars: 32001,
      }).success,
    ).toBe(false)
    expect(
      validateSchema(BrowserGetVideoTranscriptInputSchema, {
        tabId: 4,
        maxSegments: 201,
      }).success,
    ).toBe(false)
    expect(validateSchema(BrowserListTabsInputSchema, { unexpected: true }).success).toBe(false)
  })

  it('keeps the expanded browser tool catalog stable', () => {
    expect(Object.keys(BrowserToolSchemas)).toEqual([...BrowserToolNames])
    for (const contract of Object.values(BrowserToolSchemas)) {
      expect(contract.input.type).toBe('object')
    }

    expect(
      validateSchema(BrowserManageTabInputSchema, {
        tabId: 5,
        action: 'navigate',
        url: 'https://example.com',
      }).success,
    ).toBe(true)
    expect(
      validateSchema(BrowserManageTabInputSchema, {
        tabId: 5,
        action: 'create',
        url: 'https://example.com',
        active: false,
      }).success,
    ).toBe(true)
    expect(
      validateSchema(BrowserManageTabInputSchema, {
        tabId: 5,
        action: 'duplicate',
      }).success,
    ).toBe(false)
    expect(
      validateSchema(BrowserScreenshotInputSchema, {
        tabId: 5,
        format: 'png',
        fullPage: true,
      }).success,
    ).toBe(true)
    expect(
      validateSchema(BrowserInteractInputSchema, {
        tabId: 5,
        action: 'click',
        screenshotId: 'shot-1',
        x: 20,
        y: 40,
      }).success,
    ).toBe(true)
    expect(
      validateSchema(BrowserInteractInputSchema, {
        tabId: 5,
        action: 'click',
        x: 20,
        y: 40,
      }).success,
    ).toBe(false)
    expect(
      validateSchema(BrowserControlVideoInputSchema, {
        tabId: 5,
        action: 'set_playback_rate',
        playbackRate: 2,
      }).success,
    ).toBe(true)
  })

  it('validates JSON-only agent resource metadata', () => {
    expect(
      validateSchema(AgentResourceSchema, {
        kind: 'resource',
        resourceType: 'browser.tab',
        resourceId: 'tab:7',
        title: 'Example',
        metadata: { tabId: 7, selected: true, nested: ['a', 1, null] },
      }).success,
    ).toBe(true)

    expect(
      validateSchema(AgentResourceSchema, {
        kind: 'resource',
        resourceType: 'browser.tab',
        resourceId: 'tab:7',
        title: 'Example',
        metadata: { callback: () => undefined },
      }).success,
    ).toBe(false)
  })

  it('validates method-specific RPC envelopes', () => {
    const request = createRpcRequest('browser.tabs.list', { scope: 'current_window' }, 'request-1')
    expect(validateSchema(BackgroundRpcRequestSchema, request).success).toBe(true)

    expect(
      validateSchema(BackgroundRpcRequestSchema, {
        channel: 'tuple-browser-agent',
        protocolVersion: 1,
        requestId: 'request-automation',
        method: 'browser.page.invoke',
        payload: {
          tabId: 7,
          capability: 'page.interact',
          input: {
            action: 'click',
            elementRef: 'snapshot-1:element-2',
          },
        },
      }).success,
    ).toBe(true)

    expect(
      validateSchema(
        ContentRpcRequestSchema,
        createRpcRequest(
          'page.invoke',
          {
            capability: 'page.read',
            input: { mode: 'article' },
          },
          'request-2',
        ),
      ).success,
    ).toBe(true)

    expect(
      validateSchema(BackgroundRpcRequestSchema, {
        ...request,
        protocolVersion: 2,
      }).success,
    ).toBe(false)
  })

  it('throws a structured invalid-argument error', () => {
    expect(() =>
      assertSchema(BrowserReadPageInputSchema, { tabId: -1 }, 'tool input'),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_ARGUMENT' }))
  })
})
