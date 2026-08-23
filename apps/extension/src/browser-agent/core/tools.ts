import * as z from 'zod'

/**
 * 浏览器工具的**契约**部分，只保留 broker 线协议真正需要的东西。
 *
 * 每个工具的入参 schema、描述和执行体都在
 * `apps/extension/src/browser-agent/tools/<tool>/`：那些 schema 只服务于模型侧，
 * 拼出来后直接交给 ai-core，browser-core 不参与，所以不该在这里再放一份。
 */

export const BrowserToolNames = [
  'browser_list_tabs',
  'browser_describe_tab',
  'browser_manage_tab',
  'browser_read_page',
  'browser_find_in_page',
  'browser_snapshot_page',
  'browser_screenshot',
  'browser_interact',
  'browser_wait',
  'browser_control_video',
] as const

export type BrowserToolName = (typeof BrowserToolNames)[number]

const BrowserTabSummarySchema = z.strictObject({
  tabId: z.int().min(0),
  windowId: z.int(),
  title: z.string(),
  url: z.string().max(65536),
  active: z.boolean(),
  pinned: z.boolean(),
  audible: z.boolean().optional(),
  discarded: z.boolean().optional(),
})

export type BrowserTabSummary = z.output<typeof BrowserTabSummarySchema>

/**
 * `browser_list_tabs` 是唯一一个工具入参直接就是 RPC 请求的工具：它不经过 page/tab
 * capability，broker 里就是 `tabs.query`。所以这份 schema 由 rpc.ts 和扩展侧工具共用，
 * 而不是像其他工具那样各写一份。
 */
export const BrowserListTabsInputSchema = z.strictObject({
  scope: z
    .enum(['active', 'current_window', 'all_windows'])
    .optional()
    .describe('Which tabs to list. Defaults to the current window.'),
  query: z
    .string()
    .min(1)
    .max(1000)
    .optional()
    .describe('Case-insensitive substring matched against tab title and URL.'),
  limit: z.int().min(1).max(100).optional().describe('Maximum tabs to return. Defaults to 50.'),
})

export const BrowserListTabsOutputSchema = z.strictObject({
  tabs: z.array(BrowserTabSummarySchema),
  truncated: z.boolean(),
})

export type BrowserListTabsInput = z.output<typeof BrowserListTabsInputSchema>
export type BrowserListTabsOutput = z.output<typeof BrowserListTabsOutputSchema>

/**
 * 「打哪个 tab」的公共字段。rpc.ts 把 `.shape` 摊进请求信封，扩展侧的 `withTabTarget`
 * 把它前置到每个工具入参上，两边引用同一份定义才不会漂。
 */
export const BrowserTabTargetSchema = z.strictObject({
  tabId: z.int().min(0).describe('Target tab, from browser_list_tabs.'),
  expectedDocumentId: z
    .string()
    .min(1)
    .max(256)
    .optional()
    .describe('Fails the call if the tab now shows a different document.'),
  expectedRevision: z
    .int()
    .min(0)
    .optional()
    .describe('Fails the call if the page changed since this revision.'),
})
