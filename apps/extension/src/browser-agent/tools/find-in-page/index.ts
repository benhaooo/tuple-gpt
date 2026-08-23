import { defineTool } from '@tuple-gpt/ai-core'
import { PageFindInputSchema, type PageFindInput } from '../../core'
import { backgroundApi } from '../../client'
import { BrowserAgentProviderId, splitTabTarget, toolResult, withTabTarget } from '../shared'

const name = 'browser_find_in_page'
const inputSchema = withTabTarget(PageFindInputSchema)

export const findInPageTool = defineTool({
  bindingId: `browser.${name}`,
  providerId: BrowserAgentProviderId,
  version: 1,
  effect: 'read',
  parallelSafe: true,
  name,
  description:
    'Search a page for a text query and return each match with its character offsets and a surrounding snippet. maxResults caps how many come back. Cheaper than reading a whole page when you only need to know whether and where something appears.',
  inputSchema,
  execute: async (input, context) => {
    const { tabId, guard, rest } = splitTabTarget<PageFindInput>(input)
    const result = await backgroundApi(context.signal).findInPage(tabId, rest, guard)
    return toolResult(tabId, result)
  },
})
