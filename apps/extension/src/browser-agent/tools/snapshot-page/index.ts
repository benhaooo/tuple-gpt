import { defineTool } from '@tuple-gpt/ai-core'
import { PageSnapshotInputSchema, type PageSnapshotInput } from '../../core'
import { backgroundApi } from '../../client'
import { BrowserAgentProviderId, splitTabTarget, toolResult, withTabTarget } from '../shared'

const name = 'browser_snapshot_page'
const inputSchema = withTabTarget(PageSnapshotInputSchema)

export const snapshotPageTool = defineTool({
  bindingId: `browser.${name}`,
  providerId: BrowserAgentProviderId,
  version: 1,
  effect: 'read',
  parallelSafe: true,
  name,
  description:
    'Capture a structural snapshot of a page. format accessibility returns the accessibility tree, dom returns the element tree. Each element comes back with an elementRef that browser_interact and browser_wait accept. Set includeHidden to include off-screen elements; page through large trees with maxElements and nextCursor.',
  inputSchema,
  execute: async (input, context) => {
    const { tabId, guard, rest } = splitTabTarget<PageSnapshotInput>(input)
    const output = await backgroundApi(context.signal).snapshot(tabId, rest, guard)
    return toolResult(tabId, output)
  },
})
