import { defineTool } from '@tuple-gpt/ai-core'
import { PageReadInputSchema, type PageReadInput } from '../../core'
import { backgroundApi } from '../../client'
import { BrowserAgentProviderId, splitTabTarget, toolResult, withTabTarget } from '../shared'

const name = 'browser_read_page'
const inputSchema = withTabTarget(PageReadInputSchema)

export const readPageTool = defineTool({
  bindingId: `browser.${name}`,
  providerId: BrowserAgentProviderId,
  version: 1,
  effect: 'read',
  parallelSafe: true,
  name,
  description:
    "Extract a page's text. mode picks the strategy: article for the main content with navigation and ads stripped, document for the whole document, visible for only what is currently on screen. Long pages are truncated at maxChars and report truncated: true with a nextCursor; pass that cursor back to continue from where it stopped.",
  inputSchema,
  execute: async (input, context) => {
    const { tabId, guard, rest } = splitTabTarget<PageReadInput>(input)
    const result = await backgroundApi(context.signal).readPage(tabId, rest, guard)
    return toolResult(tabId, result)
  },
})
