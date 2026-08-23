import * as z from 'zod'
import { defineTool } from '@tuple-gpt/ai-core'
import { MediaControlActionSchemas, type MediaControlInput } from '../../core'
import { backgroundApi } from '../../client'
import { BrowserAgentProviderId, splitTabTarget, toolResult, withTabTarget } from '../shared'

const name = 'browser_control_video'

/**
 * 分支逐个索引而不是 `.map`：`z.discriminatedUnion` 要非空元组，`.map()` 会退化成数组。
 */
const inputSchema = z.discriminatedUnion('action', [
  withTabTarget(MediaControlActionSchemas[0]),
  withTabTarget(MediaControlActionSchemas[1]),
  withTabTarget(MediaControlActionSchemas[2]),
  withTabTarget(MediaControlActionSchemas[3]),
  withTabTarget(MediaControlActionSchemas[4]),
  withTabTarget(MediaControlActionSchemas[5]),
  withTabTarget(MediaControlActionSchemas[6]),
])

export const controlVideoTool = defineTool({
  bindingId: `browser.${name}`,
  providerId: BrowserAgentProviderId,
  version: 1,
  effect: 'write',
  parallelSafe: false,
  name,
  description:
    'Control the video or audio element on a page. action selects the command: play, pause, seek (to timeMs), set_volume (0 to 1), mute, unmute, or set_playback_rate (0.25 to 4). Returns the resulting media state.',
  inputSchema,
  execute: async (input, context) => {
    const { tabId, guard, rest } = splitTabTarget<MediaControlInput>(input)
    const result = await backgroundApi(context.signal).controlMedia(tabId, rest, guard)
    return toolResult(tabId, result)
  },
})
