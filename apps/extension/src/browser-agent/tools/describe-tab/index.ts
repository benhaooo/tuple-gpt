import { defineTool } from '@tuple-gpt/ai-core'
import { TabDescribeInputSchema, type TabDescribeInput } from '../../core'
import { backgroundApi } from '../../client'
import { BrowserAgentProviderId, splitTabTarget, toolResult, withTabTarget } from '../shared'

const name = 'browser_describe_tab'
const inputSchema = withTabTarget(TabDescribeInputSchema)

export const describeTabTool = defineTool({
  bindingId: `browser.${name}`,
  providerId: BrowserAgentProviderId,
  version: 1,
  effect: 'read',
  parallelSafe: true,
  name,
  description:
    'Describe one tab: its title, URL, load status, and page identity (documentId and revision). Set includeCapabilities to also list which page capabilities are available there. Call this first when you need the documentId or revision to pin a later call to an unchanged page.',
  inputSchema,
  /**
   * The one page-scoped tool that takes no guard: it is how a caller *obtains* a documentId and
   * revision, so pinning it to one it does not have yet would be circular. The tab-target guard
   * fields stay accepted-and-ignored, as they were before.
   */
  execute: async (input, context) => {
    const { tabId, rest } = splitTabTarget<TabDescribeInput>(input)
    const result = await backgroundApi(context.signal).describeTab(tabId, rest)
    return toolResult(tabId, result)
  },
})
