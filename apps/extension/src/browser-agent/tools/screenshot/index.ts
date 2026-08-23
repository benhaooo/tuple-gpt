import { defineTool, imageBlock, textBlock, type ToolError } from '@tuple-gpt/ai-core'
import { PageScreenshotInputSchema, type PageScreenshotInput } from '../../core'
import { backgroundApi } from '../../client'
import { BrowserAgentProviderId, json, splitTabTarget, withTabTarget } from '../shared'

const name = 'browser_screenshot'
const inputSchema = withTabTarget(PageScreenshotInputSchema)

const visionUnavailable: ToolError = {
  code: 'MODEL_VISION_UNAVAILABLE',
  message: 'The selected model cannot consume screenshot artifacts. Use page snapshot tools.',
  retryable: false,
}

export const screenshotTool = defineTool({
  bindingId: `browser.${name}`,
  providerId: BrowserAgentProviderId,
  version: 1,
  effect: 'read',
  parallelSafe: true,
  name,
  description:
    'Capture a screenshot of a page. fullPage captures beyond the viewport, format chooses png or jpeg, quality applies to jpeg, and clip restricts capture to a region. Returns a screenshotId that browser_interact accepts for clicking by coordinate. Only usable by a model that can read images.',
  inputSchema,
  /**
   * 唯一返回图片的工具：元数据走 text part，像素走 image part 让 transport 直接
   * 交给模型。base64 从 text 一半里剥掉，避免同一份数据传两遍。
   *
   * 视觉能力是这次调用的硬前提，所以在发请求之前判掉。
   */
  execute: async (input, context) => {
    if (!context.modelCapabilities?.inputModalities.includes('image')) {
      return { type: 'failed', error: visionUnavailable }
    }
    const { tabId, guard, rest } = splitTabTarget<PageScreenshotInput>(input)
    const { data, ...metadata } = await backgroundApi(context.signal).screenshot(tabId, rest, guard)
    return {
      type: 'completed',
      output: {
        parts: [
          textBlock(json({ tabId, result: metadata })),
          imageBlock(
            data,
            metadata.artifact.mimeType,
            `artifact://${metadata.artifact.artifactId}`,
          ),
        ],
      },
    }
  },
})
