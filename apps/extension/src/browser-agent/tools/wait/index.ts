import * as z from 'zod'
import { defineTool } from '@tuple-gpt/ai-core'
import { PageWaitConditionSchemas, type PageWaitInput } from '../../core'
import { backgroundApi } from '../../client'
import { BrowserAgentProviderId, splitTabTarget, toolResult, withTabTarget } from '../shared'

const name = 'browser_wait'

/**
 * 分支逐个索引而不是 `.map`：`z.discriminatedUnion` 要非空元组，`.map()` 会退化成数组。
 */
const inputSchema = z.discriminatedUnion('condition', [
  withTabTarget(PageWaitConditionSchemas[0]),
  withTabTarget(PageWaitConditionSchemas[1]),
  withTabTarget(PageWaitConditionSchemas[2]),
  withTabTarget(PageWaitConditionSchemas[3]),
  withTabTarget(PageWaitConditionSchemas[4]),
])

export const waitTool = defineTool({
  bindingId: `browser.${name}`,
  providerId: BrowserAgentProviderId,
  version: 1,
  effect: 'read',
  parallelSafe: true,
  name,
  description:
    'Block until a page condition holds. condition selects what to wait for: time (a fixed delayMs), element (an elementRef reaching attached, visible, hidden, enabled, or disabled), text (a string becoming present or absent), url (matching urlPattern), or network_idle (no requests for idleMs). Every condition accepts timeoutMs and reports whether it was satisfied.',
  inputSchema,
  execute: async (input, context) => {
    const { tabId, guard, rest } = splitTabTarget<PageWaitInput>(input)
    const result = await backgroundApi(context.signal).wait(tabId, rest, guard)
    return toolResult(tabId, result)
  },
})
