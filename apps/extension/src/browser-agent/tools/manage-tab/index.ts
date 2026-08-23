import * as z from 'zod'
import { defineTool } from '@tuple-gpt/ai-core'
import { TabManageActionSchemas, type TabManageInput } from '../../core'
import { backgroundApi } from '../../client'
import { BrowserAgentProviderId, splitTabTarget, toolResult, withTabTarget } from '../shared'

const name = 'browser_manage_tab'

/**
 * 分支逐个索引而不是 `.map`：`z.discriminatedUnion` 要非空元组，`.map()` 会退化成数组。
 */
const inputSchema = z.discriminatedUnion('action', [
  withTabTarget(TabManageActionSchemas[0]),
  withTabTarget(TabManageActionSchemas[1]),
  withTabTarget(TabManageActionSchemas[2]),
  withTabTarget(TabManageActionSchemas[3]),
  withTabTarget(TabManageActionSchemas[4]),
  withTabTarget(TabManageActionSchemas[5]),
  withTabTarget(TabManageActionSchemas[6]),
])

export const manageTabTool = defineTool({
  bindingId: `browser.${name}`,
  providerId: BrowserAgentProviderId,
  version: 1,
  effect: 'write',
  parallelSafe: false,
  name,
  description:
    'Change tab state. action selects what to do: activate, reload (optionally bypassCache), create (optionally with url and active), close, navigate (requires url), go_back, or go_forward.',
  inputSchema,
  execute: async (input, context) => {
    const { tabId, guard, rest } = splitTabTarget<TabManageInput>(input)
    const result = await backgroundApi(context.signal).manageTab(tabId, rest, guard)
    return toolResult(tabId, result)
  },
})
