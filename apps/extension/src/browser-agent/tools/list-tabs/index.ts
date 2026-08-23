import { defineTool, textBlock } from '@tuple-gpt/ai-core'
import { BrowserListTabsInputSchema } from '../../core'
import { backgroundApi } from '../../client'
import { BrowserAgentProviderId, json } from '../shared'

const name = 'browser_list_tabs'

/** 唯一没有 tab 定位字段的工具——它就是用来找 tab 的。 */
const inputSchema = BrowserListTabsInputSchema

export const listTabsTool = defineTool({
  bindingId: `browser.${name}`,
  providerId: BrowserAgentProviderId,
  version: 1,
  effect: 'read',
  parallelSafe: true,
  name,
  description:
    'List the browser tabs this agent can reach. Use scope to choose between the active tab, the current window, or every window; query filters by title and URL substring; limit caps the result count. Returns tabId values the other browser tools take as input.',
  inputSchema,
  /** 唯一不经 capability 的工具：background 里直接就是 `chrome.tabs.query`。 */
  execute: async (input, context) => ({
    type: 'completed',
    output: {
      parts: [textBlock(json({ result: await backgroundApi(context.signal).listTabs(input) }))],
    },
  }),
})
