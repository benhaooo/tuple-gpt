import * as z from 'zod'
import { defineTool } from '@tuple-gpt/ai-core'
import { PageInteractActionSchemas, type PageInteractInput } from '../../core'
import { backgroundApi } from '../../client'
import { BrowserAgentProviderId, splitTabTarget, toolResult, withTabTarget } from '../shared'

const name = 'browser_interact'

/**
 * A plain union, not a discriminated one: `click` and `hover` each have two
 * variants (by element ref, by screenshot coordinates), so `action` alone does
 * not select a single member.
 *
 * The members are indexed rather than mapped so the tuple type survives:
 * `z.union` needs a non-empty tuple, and `.map()` would widen it to an array.
 */
const inputSchema = z.union([
  withTabTarget(PageInteractActionSchemas[0]),
  withTabTarget(PageInteractActionSchemas[1]),
  withTabTarget(PageInteractActionSchemas[2]),
  withTabTarget(PageInteractActionSchemas[3]),
  withTabTarget(PageInteractActionSchemas[4]),
  withTabTarget(PageInteractActionSchemas[5]),
  withTabTarget(PageInteractActionSchemas[6]),
  withTabTarget(PageInteractActionSchemas[7]),
])

export const interactTool = defineTool({
  bindingId: `browser.${name}`,
  providerId: BrowserAgentProviderId,
  version: 1,
  effect: 'write',
  parallelSafe: false,
  name,
  description:
    'Act on a page. action selects the gesture: click, hover, type, press_key, scroll, or select. Target an element with an elementRef from browser_snapshot_page, or a coordinate with a screenshotId from browser_screenshot plus x and y. type takes text and can clear the field first or submit it; select takes values.',
  inputSchema,
  execute: async (input, context) => {
    const { tabId, guard, rest } = splitTabTarget<PageInteractInput>(input)
    const result = await backgroundApi(context.signal).interact(tabId, rest, guard)
    return toolResult(tabId, result)
  },
})
