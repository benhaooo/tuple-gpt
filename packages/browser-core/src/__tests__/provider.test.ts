import { describe, expect, it, vi } from 'vitest'
import {
  BrowserCoreError,
  CapabilityNotApplicableError,
  CapabilityRegistry,
  PageReadOutputSchema,
  type CapabilityExecutionContext,
  type CapabilityProvider,
} from '..'
import type { Static } from '@sinclair/typebox'

interface TestContext extends CapabilityExecutionContext {
  url: string
}

function createPageReadResult(text: string): Static<typeof PageReadOutputSchema> {
  return {
    page: {
      title: 'Example',
      url: 'https://example.com',
      documentId: 'document-1',
      revision: 0,
    },
    mode: 'article',
    snapshotId: 'snapshot-1',
    text,
    capturedAt: new Date(0).toISOString(),
    truncated: false,
  }
}

function context(): TestContext {
  return { signal: new AbortController().signal, url: 'https://example.com' }
}

describe('CapabilityRegistry', () => {
  it('selects the highest-priority matching provider', async () => {
    const registry = new CapabilityRegistry<TestContext>()
    const lowExecute = vi.fn(() => createPageReadResult('low'))
    const highExecute = vi.fn(() => createPageReadResult('high'))

    registry.register({
      id: 'generic',
      capability: 'page.read',
      priority: 0,
      probe: () => true,
      execute: lowExecute,
    })
    registry.register({
      id: 'specific',
      capability: 'page.read',
      priority: 100,
      probe: () => true,
      execute: highExecute,
    })

    const result = await registry.invoke('page.read', {}, context())
    expect(result.text).toBe('high')
    expect(highExecute).toHaveBeenCalledOnce()
    expect(lowExecute).not.toHaveBeenCalled()
  })

  it('falls back only when a provider reports not-applicable', async () => {
    const registry = new CapabilityRegistry<TestContext>()
    registry.register({
      id: 'specific',
      capability: 'page.read',
      priority: 100,
      probe: () => true,
      execute: () => {
        throw new CapabilityNotApplicableError()
      },
    })
    registry.register({
      id: 'generic',
      capability: 'page.read',
      priority: 0,
      probe: () => true,
      execute: () => createPageReadResult('fallback'),
    })

    await expect(registry.invoke('page.read', {}, context())).resolves.toMatchObject({
      text: 'fallback',
    })
  })

  it('rejects ambiguous matching providers at the same priority', async () => {
    const registry = new CapabilityRegistry<TestContext>()
    for (const id of ['one', 'two']) {
      registry.register({
        id,
        capability: 'page.read',
        priority: 10,
        probe: () => true,
        execute: () => createPageReadResult(id),
      })
    }

    await expect(registry.invoke('page.read', {}, context())).rejects.toMatchObject({
      code: 'CAPABILITY_PROVIDER_CONFLICT',
    })
  })

  it('validates inputs before executing providers', async () => {
    const execute = vi.fn(() => createPageReadResult('unused'))
    const registry = new CapabilityRegistry<TestContext>()
    registry.register({
      id: 'generic',
      capability: 'page.read',
      priority: 0,
      probe: () => true,
      execute,
    })

    await expect(registry.invoke('page.read', { maxChars: 50 }, context())).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    })
    expect(execute).not.toHaveBeenCalled()
  })

  it('rejects invalid provider output', async () => {
    const registry = new CapabilityRegistry<TestContext>()
    registry.register({
      id: 'broken',
      capability: 'page.read',
      priority: 0,
      probe: () => true,
      execute: () => ({ text: 'missing required fields' }) as never,
    })

    await expect(registry.invoke('page.read', {}, context())).rejects.toMatchObject({
      code: 'PROVIDER_OUTPUT_INVALID',
    })
  })

  it('describes supported capabilities and handles aborts', async () => {
    const registry = new CapabilityRegistry<TestContext>()
    const provider: CapabilityProvider<TestContext, 'page.read'> = {
      id: 'generic',
      capability: 'page.read',
      priority: 0,
      probe: () => true,
      execute: () => createPageReadResult('text'),
    }
    registry.register(provider)

    await expect(registry.describe(context())).resolves.toEqual([{ id: 'page.read', version: 1 }])

    const controller = new AbortController()
    controller.abort()
    await expect(
      registry.invoke('page.read', {}, { signal: controller.signal, url: 'https://example.com' }),
    ).rejects.toBeInstanceOf(BrowserCoreError)
  })
})
