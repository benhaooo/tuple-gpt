import {
  type BrowserToolName,
  BrowserToolNames,
  BrowserToolSchemas,
  type BrokerInvokeRequest,
  type BrowserListTabsInput,
} from '@tuple-gpt/browser-core'
import { defineTool, imageBlock, textBlock } from '@tuple-gpt/ai-core'
import type {
  JsonObject,
  JsonValue,
  ToolApprovalGate,
  ToolBinding,
  ToolError,
  ToolExecutionContext,
  ToolExecutionResult,
  ToolOutputPart,
} from '@tuple-gpt/ai-core'
import type { BrowserAgentGateway } from './types'

interface ApprovalPreview {
  tabId: number
  title?: string
  url?: string
  action: string
  elementRef?: string
  riskReason: string
  screenshotArtifactId?: string
}

/**
 * 一个浏览器工具的全部知识都在这里：怎么执行、要不要前置检查、要不要审批。
 * 新增工具只需往 {@link browserTools} 加一条，不用改别的地方。
 */
interface BrowserToolSpec {
  /** 发给模型的工具说明。 */
  description: string
  /** 有副作用的工具标 `write`，缺省 `read`（可并行）。 */
  effect?: 'write'
  /** 执行工具并直接给出交给模型的 part 列表——哪些是文本、哪些是图片由工具自己决定。 */
  run: (
    gateway: BrowserAgentGateway,
    input: JsonObject,
    context: ToolExecutionContext,
  ) => Promise<ToolOutputPart[]>
  /** 调用前的硬前提，返回 error 就不发请求。在审批之前跑，避免让用户批准一件注定失败的事。 */
  preflight?: (context: ToolExecutionContext) => ToolError | undefined
  /** 返回风险描述表示这次调用需要用户批准，返回 undefined 表示可直接执行。 */
  approval?: (input: JsonObject) => string | undefined
}

function json(value: unknown): JsonValue {
  return JSON.parse(JSON.stringify(value)) as JsonValue
}

function failed(error: unknown): ToolExecutionResult {
  return {
    type: 'failed',
    error: {
      code: 'BROWSER_AGENT_ERROR',
      message: error instanceof Error ? error.message : String(error),
    },
  }
}

/** 发一次 capability 请求，返回未加工的输出——10 个页面工具共用这段。 */
async function invokePage(
  gateway: BrowserAgentGateway,
  capability: BrokerInvokeRequest['capability'],
  input: JsonObject,
  context: ToolExecutionContext,
): Promise<{ tabId: number; output: unknown }> {
  const { tabId, expectedDocumentId, expectedRevision, ...capabilityInput } =
    input as JsonObject & {
      tabId: number
      expectedDocumentId?: string
      expectedRevision?: number
    }
  const response = await gateway.invoke(
    {
      tabId,
      capability,
      input: capabilityInput as never,
      ...(expectedDocumentId ? { expectedDocumentId } : {}),
      ...(expectedRevision === undefined ? {} : { expectedRevision }),
    } as BrokerInvokeRequest,
    context.signal,
  )
  return { tabId, output: response.output }
}

/** 大多数页面工具的形状：整个 capability 输出作为一个 text part。 */
function pageText(capability: BrokerInvokeRequest['capability']): BrowserToolSpec['run'] {
  return async (gateway, input, context) => {
    const { tabId, output } = await invokePage(gateway, capability, input, context)
    return [textBlock(json({ tabId, result: output }))]
  }
}

const visionUnavailable: ToolError = {
  code: 'MODEL_VISION_UNAVAILABLE',
  message: 'The selected model cannot consume screenshot artifacts. Use page snapshot tools.',
  retryable: false,
}

type ScreenshotOutput = {
  data?: string
  artifact?: { artifactId?: string; mimeType?: string }
}

/**
 * 唯一返回图片的工具：元数据走 text part，像素走 image part 让 transport 直接
 * 交给模型。base64 从 text 一半里剥掉，避免同一份数据传两遍。
 */
const runScreenshot: BrowserToolSpec['run'] = async (gateway, input, context) => {
  const { tabId, output } = await invokePage(gateway, 'page.screenshot', input, context)
  const result = output as ScreenshotOutput
  const artifactId = result.artifact?.artifactId
  if (!result.data || !artifactId) return [textBlock(json({ tabId, result }))]
  const { data, ...metadata } = result
  return [
    textBlock(json({ tabId, result: metadata })),
    imageBlock(data, result.artifact?.mimeType ?? 'image/png', `artifact://${artifactId}`),
  ]
}

/** 点击、输入、选择、回车都可能产生不可撤销的副作用，逐个说明风险来源。 */
function interactApproval(input: JsonObject): string | undefined {
  if (input.action === 'click') {
    return 'The target click cannot yet be classified as a side-effect-free navigation.'
  }
  if (input.action === 'type') {
    return input.submit === true
      ? 'This action enters text and submits it to the page.'
      : 'The target field cannot yet be proven non-sensitive.'
  }
  if (input.action === 'select') {
    return 'Changing this control may alter account, permission, or purchase state.'
  }
  if (input.action === 'press_key' && ['Enter', 'NumpadEnter'].includes(String(input.key))) {
    return 'Pressing Enter may submit a form or trigger an external side effect.'
  }
  return undefined
}

const browserTools: Record<BrowserToolName, BrowserToolSpec> = {
  browser_list_tabs: {
    description: 'List browser tabs available to the agent.',
    run: async (gateway, input, context) => [
      textBlock(
        json({ result: await gateway.listTabs(input as BrowserListTabsInput, context.signal) }),
      ),
    ],
  },
  browser_describe_tab: {
    description: 'Describe a browser tab and its available capabilities.',
    run: pageText('tab.describe'),
  },
  browser_manage_tab: {
    description: 'Create, activate, reload, navigate, go back, go forward, or close a browser tab.',
    effect: 'write',
    run: pageText('tab.manage'),
    approval: input =>
      input.action === 'close'
        ? 'Closing a browser tab discards a user-visible resource.'
        : undefined,
  },
  browser_read_page: {
    description: 'Read text from a browser page.',
    run: pageText('page.read'),
  },
  browser_find_in_page: {
    description: 'Find text in a browser page.',
    run: pageText('page.find'),
  },
  browser_snapshot_page: {
    description: 'Capture an accessibility or DOM snapshot of a page.',
    run: pageText('page.snapshot'),
  },
  browser_screenshot: {
    description: 'Capture a screenshot of a page.',
    run: runScreenshot,
    preflight: context =>
      context.modelCapabilities?.inputModalities.includes('image') ? undefined : visionUnavailable,
  },
  browser_interact: {
    description: 'Interact with a page element or coordinate.',
    effect: 'write',
    run: pageText('page.interact'),
    approval: interactApproval,
  },
  browser_wait: {
    description: 'Wait for a page condition.',
    run: pageText('page.wait'),
  },
  browser_get_video_transcript: {
    description: 'Get a transcript from a supported video page.',
    run: pageText('media.transcript'),
  },
  browser_control_video: {
    description: 'Control playback of a video or audio element.',
    effect: 'write',
    run: pageText('media.control'),
  },
}

async function createApprovalPreview(
  gateway: BrowserAgentGateway,
  name: BrowserToolName,
  input: JsonObject & { tabId: number },
  riskReason: string,
  signal: AbortSignal,
): Promise<ApprovalPreview> {
  const preview: ApprovalPreview = {
    tabId: input.tabId,
    action: `${name}:${String(input.action ?? 'invoke')}`,
    riskReason,
    ...(typeof input.elementRef === 'string' ? { elementRef: input.elementRef } : {}),
  }
  try {
    const page = await gateway.describePage(input.tabId, signal)
    preview.title = page.page.title
    preview.url = page.page.url
  } catch {
    // Approval previews remain usable when page metadata is temporarily unavailable.
  }
  try {
    const shot = await gateway.invoke(
      { tabId: input.tabId, capability: 'page.screenshot', input: {} },
      signal,
    )
    if (shot.capability === 'page.screenshot') {
      preview.screenshotArtifactId = shot.output.artifact.artifactId
    }
  } catch {
    // The approval can still be shown without a screenshot artifact.
  }
  return preview
}

/**
 * 把工具声明的风险策略接到 ai-core 的审批门上：策略只回答"这次调用为什么危险"，
 * 抓预览、拼 interaction 由这里做。`defineTool` 保证已批准的重入不会再进这个函数。
 */
function approvalGate(
  gateway: BrowserAgentGateway,
  name: BrowserToolName,
  policy: NonNullable<BrowserToolSpec['approval']>,
): ToolApprovalGate {
  return async (input, context) => {
    const riskReason = policy(input)
    if (!riskReason) return undefined
    return {
      kind: 'browser.approval',
      message: 'This browser action needs your approval before it runs.',
      payload: json(
        await createApprovalPreview(
          gateway,
          name,
          input as JsonObject & { tabId: number },
          riskReason,
          context.signal,
        ),
      ),
    }
  }
}

/** 所有工具共用的执行流程：前置检查 → 执行。审批门在 `defineTool` 里。 */
async function runTool(
  gateway: BrowserAgentGateway,
  spec: BrowserToolSpec,
  input: JsonObject,
  context: ToolExecutionContext,
): Promise<ToolExecutionResult> {
  try {
    const blocked = spec.preflight?.(context)
    if (blocked) return { type: 'failed', error: blocked }
    return { type: 'completed', output: { parts: await spec.run(gateway, input, context) } }
  } catch (error) {
    return failed(error)
  }
}

export function createBrowserAgentTools(gateway: BrowserAgentGateway): ToolBinding[] {
  return BrowserToolNames.map(name => {
    const spec = browserTools[name]
    return defineTool({
      bindingId: `browser.${name}`,
      providerId: 'browser-agent',
      version: 1,
      effect: spec.effect ?? 'read',
      parallelSafe: spec.effect !== 'write',
      name,
      description: spec.description,
      inputSchema: BrowserToolSchemas[name].input as Record<string, unknown>,
      execute: (input, context) => runTool(gateway, spec, input, context),
      ...(spec.approval ? { approval: approvalGate(gateway, name, spec.approval) } : {}),
    })
  })
}
