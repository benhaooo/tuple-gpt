import { Type, type Static, type TObject, type TSchema } from '@sinclair/typebox'
import {
  MediaControlActionSchemas,
  MediaControlOutputSchema,
  PageInteractActionSchemas,
  PageInteractOutputSchema,
  PageScreenshotInputSchema,
  PageScreenshotOutputSchema,
  PageSnapshotInputSchema,
  PageSnapshotOutputSchema,
  PageWaitConditionSchemas,
  PageWaitOutputSchema,
  TabDescribeInputSchema,
  TabDescribeOutputSchema,
  TabManageActionSchemas,
  TabManageOutputSchema,
} from './automation'
import {
  MediaTranscriptInputSchema,
  MediaTranscriptOutputSchema,
  PageFindInputSchema,
  PageFindOutputSchema,
  PageReadInputSchema,
  PageReadOutputSchema,
} from './capabilities'
import { ExactObjectOptions } from './common'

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
  'browser_get_video_transcript',
  'browser_control_video',
] as const

export type BrowserToolName = (typeof BrowserToolNames)[number]

export const BrowserToolNameSchema = Type.Union(BrowserToolNames.map(name => Type.Literal(name)))

export const BrowserTabSummarySchema = Type.Object(
  {
    tabId: Type.Integer({ minimum: 0 }),
    windowId: Type.Integer(),
    title: Type.String(),
    url: Type.String({ maxLength: 65536 }),
    active: Type.Boolean(),
    pinned: Type.Boolean(),
    audible: Type.Optional(Type.Boolean()),
    discarded: Type.Optional(Type.Boolean()),
  },
  ExactObjectOptions,
)

export type BrowserTabSummary = Static<typeof BrowserTabSummarySchema>

export const BrowserListTabsInputSchema = Type.Object(
  {
    scope: Type.Optional(
      Type.Union([
        Type.Literal('active'),
        Type.Literal('current_window'),
        Type.Literal('all_windows'),
      ]),
    ),
    query: Type.Optional(Type.String({ minLength: 1, maxLength: 1000 })),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
  },
  ExactObjectOptions,
)

export const BrowserListTabsOutputSchema = Type.Object(
  {
    tabs: Type.Array(BrowserTabSummarySchema),
    truncated: Type.Boolean(),
  },
  ExactObjectOptions,
)

export type BrowserListTabsInput = Static<typeof BrowserListTabsInputSchema>
export type BrowserListTabsOutput = Static<typeof BrowserListTabsOutputSchema>

export const BrowserTabTargetSchema = Type.Object(
  {
    tabId: Type.Integer({ minimum: 0 }),
    expectedDocumentId: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
    expectedRevision: Type.Optional(Type.Integer({ minimum: 0 })),
  },
  ExactObjectOptions,
)

export type BrowserTabTarget = Static<typeof BrowserTabTargetSchema>

function withTabTarget<TSchema extends TObject>(schema: TSchema) {
  return Type.Composite([BrowserTabTargetSchema, schema], ExactObjectOptions)
}

function objectUnion<TSchemas extends TSchema[]>(schemas: [...TSchemas]) {
  return { ...Type.Union(schemas), type: 'object' as const }
}

export const BrowserDescribeTabInputSchema = withTabTarget(TabDescribeInputSchema)
export const BrowserDescribeTabOutputSchema = Type.Object(
  {
    tabId: Type.Integer({ minimum: 0 }),
    result: TabDescribeOutputSchema,
  },
  ExactObjectOptions,
)

export type BrowserDescribeTabInput = Static<typeof BrowserDescribeTabInputSchema>
export type BrowserDescribeTabOutput = Static<typeof BrowserDescribeTabOutputSchema>

export const BrowserManageTabInputSchema = objectUnion([
  withTabTarget(TabManageActionSchemas[0]),
  withTabTarget(TabManageActionSchemas[1]),
  withTabTarget(TabManageActionSchemas[2]),
  withTabTarget(TabManageActionSchemas[3]),
  withTabTarget(TabManageActionSchemas[4]),
  withTabTarget(TabManageActionSchemas[5]),
  withTabTarget(TabManageActionSchemas[6]),
])
export const BrowserManageTabOutputSchema = Type.Object(
  {
    tabId: Type.Integer({ minimum: 0 }),
    result: TabManageOutputSchema,
  },
  ExactObjectOptions,
)

export type BrowserManageTabInput = Static<typeof BrowserManageTabInputSchema>
export type BrowserManageTabOutput = Static<typeof BrowserManageTabOutputSchema>

export const BrowserReadPageInputSchema = withTabTarget(PageReadInputSchema)

export const BrowserReadPageOutputSchema = Type.Object(
  {
    tabId: Type.Integer({ minimum: 0 }),
    result: PageReadOutputSchema,
  },
  ExactObjectOptions,
)

export type BrowserReadPageInput = Static<typeof BrowserReadPageInputSchema>
export type BrowserReadPageOutput = Static<typeof BrowserReadPageOutputSchema>

export const BrowserFindInPageInputSchema = withTabTarget(PageFindInputSchema)

export const BrowserFindInPageOutputSchema = Type.Object(
  {
    tabId: Type.Integer({ minimum: 0 }),
    result: PageFindOutputSchema,
  },
  ExactObjectOptions,
)

export type BrowserFindInPageInput = Static<typeof BrowserFindInPageInputSchema>
export type BrowserFindInPageOutput = Static<typeof BrowserFindInPageOutputSchema>

export const BrowserSnapshotPageInputSchema = withTabTarget(PageSnapshotInputSchema)
export const BrowserSnapshotPageOutputSchema = Type.Object(
  {
    tabId: Type.Integer({ minimum: 0 }),
    result: PageSnapshotOutputSchema,
  },
  ExactObjectOptions,
)

export type BrowserSnapshotPageInput = Static<typeof BrowserSnapshotPageInputSchema>
export type BrowserSnapshotPageOutput = Static<typeof BrowserSnapshotPageOutputSchema>

export const BrowserScreenshotInputSchema = withTabTarget(PageScreenshotInputSchema)
export const BrowserScreenshotOutputSchema = Type.Object(
  {
    tabId: Type.Integer({ minimum: 0 }),
    result: PageScreenshotOutputSchema,
  },
  ExactObjectOptions,
)

export type BrowserScreenshotInput = Static<typeof BrowserScreenshotInputSchema>
export type BrowserScreenshotOutput = Static<typeof BrowserScreenshotOutputSchema>

export const BrowserInteractInputSchema = objectUnion([
  withTabTarget(PageInteractActionSchemas[0]),
  withTabTarget(PageInteractActionSchemas[1]),
  withTabTarget(PageInteractActionSchemas[2]),
  withTabTarget(PageInteractActionSchemas[3]),
  withTabTarget(PageInteractActionSchemas[4]),
  withTabTarget(PageInteractActionSchemas[5]),
  withTabTarget(PageInteractActionSchemas[6]),
  withTabTarget(PageInteractActionSchemas[7]),
])
export const BrowserInteractOutputSchema = Type.Object(
  {
    tabId: Type.Integer({ minimum: 0 }),
    result: PageInteractOutputSchema,
  },
  ExactObjectOptions,
)

export type BrowserInteractInput = Static<typeof BrowserInteractInputSchema>
export type BrowserInteractOutput = Static<typeof BrowserInteractOutputSchema>

export const BrowserWaitInputSchema = objectUnion([
  withTabTarget(PageWaitConditionSchemas[0]),
  withTabTarget(PageWaitConditionSchemas[1]),
  withTabTarget(PageWaitConditionSchemas[2]),
  withTabTarget(PageWaitConditionSchemas[3]),
  withTabTarget(PageWaitConditionSchemas[4]),
])
export const BrowserWaitOutputSchema = Type.Object(
  {
    tabId: Type.Integer({ minimum: 0 }),
    result: PageWaitOutputSchema,
  },
  ExactObjectOptions,
)

export type BrowserWaitInput = Static<typeof BrowserWaitInputSchema>
export type BrowserWaitOutput = Static<typeof BrowserWaitOutputSchema>

export const BrowserGetVideoTranscriptInputSchema = withTabTarget(MediaTranscriptInputSchema)

export const BrowserGetVideoTranscriptOutputSchema = Type.Object(
  {
    tabId: Type.Integer({ minimum: 0 }),
    result: MediaTranscriptOutputSchema,
  },
  ExactObjectOptions,
)

export type BrowserGetVideoTranscriptInput = Static<typeof BrowserGetVideoTranscriptInputSchema>
export type BrowserGetVideoTranscriptOutput = Static<typeof BrowserGetVideoTranscriptOutputSchema>

export const BrowserControlVideoInputSchema = objectUnion([
  withTabTarget(MediaControlActionSchemas[0]),
  withTabTarget(MediaControlActionSchemas[1]),
  withTabTarget(MediaControlActionSchemas[2]),
  withTabTarget(MediaControlActionSchemas[3]),
  withTabTarget(MediaControlActionSchemas[4]),
  withTabTarget(MediaControlActionSchemas[5]),
  withTabTarget(MediaControlActionSchemas[6]),
])
export const BrowserControlVideoOutputSchema = Type.Object(
  {
    tabId: Type.Integer({ minimum: 0 }),
    result: MediaControlOutputSchema,
  },
  ExactObjectOptions,
)

export type BrowserControlVideoInput = Static<typeof BrowserControlVideoInputSchema>
export type BrowserControlVideoOutput = Static<typeof BrowserControlVideoOutputSchema>

export const BrowserToolSchemas = {
  browser_list_tabs: {
    input: BrowserListTabsInputSchema,
    output: BrowserListTabsOutputSchema,
  },
  browser_describe_tab: {
    input: BrowserDescribeTabInputSchema,
    output: BrowserDescribeTabOutputSchema,
  },
  browser_manage_tab: {
    input: BrowserManageTabInputSchema,
    output: BrowserManageTabOutputSchema,
  },
  browser_read_page: {
    input: BrowserReadPageInputSchema,
    output: BrowserReadPageOutputSchema,
  },
  browser_find_in_page: {
    input: BrowserFindInPageInputSchema,
    output: BrowserFindInPageOutputSchema,
  },
  browser_snapshot_page: {
    input: BrowserSnapshotPageInputSchema,
    output: BrowserSnapshotPageOutputSchema,
  },
  browser_screenshot: {
    input: BrowserScreenshotInputSchema,
    output: BrowserScreenshotOutputSchema,
  },
  browser_interact: {
    input: BrowserInteractInputSchema,
    output: BrowserInteractOutputSchema,
  },
  browser_wait: {
    input: BrowserWaitInputSchema,
    output: BrowserWaitOutputSchema,
  },
  browser_get_video_transcript: {
    input: BrowserGetVideoTranscriptInputSchema,
    output: BrowserGetVideoTranscriptOutputSchema,
  },
  browser_control_video: {
    input: BrowserControlVideoInputSchema,
    output: BrowserControlVideoOutputSchema,
  },
} as const

type BrowserToolContractFor<K extends BrowserToolName> = (typeof BrowserToolSchemas)[K]

export type BrowserToolInput<K extends BrowserToolName> = Static<BrowserToolContractFor<K>['input']>
export type BrowserToolOutput<K extends BrowserToolName> = Static<
  BrowserToolContractFor<K>['output']
>
