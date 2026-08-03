import { Type, type Static, type TSchema } from '@sinclair/typebox'
import {
  MediaControlInputSchema,
  MediaControlOutputSchema,
  PageInteractInputSchema,
  PageInteractOutputSchema,
  PageScreenshotInputSchema,
  PageScreenshotOutputSchema,
  PageSnapshotInputSchema,
  PageSnapshotOutputSchema,
  PageWaitInputSchema,
  PageWaitOutputSchema,
  TabDescribeInputSchema,
  TabDescribeOutputSchema,
  TabManageInputSchema,
  TabManageOutputSchema,
} from './automation'
import {
  CapabilityVersionSchema,
  CursorSchema,
  ExactObjectOptions,
  NonEmptyStringSchema,
  PageIdentitySchema,
  TimestampSchema,
  TranscriptLanguageSchema,
  type PageIdentity,
  type TranscriptLanguage,
} from './common'

export { CapabilityVersionSchema, PageIdentitySchema, TranscriptLanguageSchema }
export type { PageIdentity, TranscriptLanguage }

export const PageReadModeSchema = Type.Union([
  Type.Literal('article'),
  Type.Literal('document'),
  Type.Literal('visible'),
])

export type PageReadMode = Static<typeof PageReadModeSchema>

export const PageReadInputSchema = Type.Object(
  {
    mode: Type.Optional(PageReadModeSchema),
    frameId: Type.Optional(Type.Integer({ minimum: 0 })),
    cursor: Type.Optional(CursorSchema),
    maxChars: Type.Optional(Type.Integer({ minimum: 1000, maximum: 32000 })),
  },
  ExactObjectOptions,
)

export type PageReadInput = Static<typeof PageReadInputSchema>

export const PageReadOutputSchema = Type.Object(
  {
    page: PageIdentitySchema,
    mode: PageReadModeSchema,
    snapshotId: NonEmptyStringSchema,
    text: Type.String(),
    capturedAt: TimestampSchema,
    truncated: Type.Boolean(),
    nextCursor: Type.Optional(CursorSchema),
  },
  ExactObjectOptions,
)

export type PageReadOutput = Static<typeof PageReadOutputSchema>

export const PageFindInputSchema = Type.Object(
  {
    query: Type.String({ minLength: 1, maxLength: 1000 }),
    frameId: Type.Optional(Type.Integer({ minimum: 0 })),
    maxResults: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
  },
  ExactObjectOptions,
)

export type PageFindInput = Static<typeof PageFindInputSchema>

export const PageFindMatchSchema = Type.Object(
  {
    index: Type.Integer({ minimum: 0 }),
    startOffset: Type.Integer({ minimum: 0 }),
    endOffset: Type.Integer({ minimum: 0 }),
    snippet: Type.String(),
  },
  ExactObjectOptions,
)

export type PageFindMatch = Static<typeof PageFindMatchSchema>

export const PageFindOutputSchema = Type.Object(
  {
    page: PageIdentitySchema,
    snapshotId: NonEmptyStringSchema,
    query: Type.String(),
    matches: Type.Array(PageFindMatchSchema),
    truncated: Type.Boolean(),
    capturedAt: TimestampSchema,
  },
  ExactObjectOptions,
)

export type PageFindOutput = Static<typeof PageFindOutputSchema>

export const TranscriptSegmentSchema = Type.Object(
  {
    startMs: Type.Number({ minimum: 0 }),
    endMs: Type.Optional(Type.Number({ minimum: 0 })),
    text: Type.String(),
  },
  ExactObjectOptions,
)

export type TranscriptSegment = Static<typeof TranscriptSegmentSchema>

export const MediaIdentitySchema = Type.Object(
  {
    id: NonEmptyStringSchema,
    kind: Type.Literal('video'),
    title: Type.Optional(Type.String()),
    durationMs: Type.Optional(Type.Number({ minimum: 0 })),
  },
  ExactObjectOptions,
)

export type MediaIdentity = Static<typeof MediaIdentitySchema>

export const MediaTranscriptInputSchema = Type.Object(
  {
    language: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
    startMs: Type.Optional(Type.Number({ minimum: 0 })),
    endMs: Type.Optional(Type.Number({ minimum: 0 })),
    cursor: Type.Optional(CursorSchema),
    maxSegments: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 })),
  },
  ExactObjectOptions,
)

export type MediaTranscriptInput = Static<typeof MediaTranscriptInputSchema>

export const MediaTranscriptOutputSchema = Type.Object(
  {
    page: PageIdentitySchema,
    media: MediaIdentitySchema,
    language: TranscriptLanguageSchema,
    availableLanguages: Type.Array(TranscriptLanguageSchema),
    segments: Type.Array(TranscriptSegmentSchema),
    capturedAt: TimestampSchema,
    truncated: Type.Boolean(),
    nextCursor: Type.Optional(CursorSchema),
  },
  ExactObjectOptions,
)

export type MediaTranscriptOutput = Static<typeof MediaTranscriptOutputSchema>

interface CapabilityContract<TInput extends TSchema, TOutput extends TSchema> {
  version: 1
  input: TInput
  output: TOutput
}

export const CapabilitySchemas = {
  'tab.describe': {
    version: 1,
    input: TabDescribeInputSchema,
    output: TabDescribeOutputSchema,
  },
  'tab.manage': {
    version: 1,
    input: TabManageInputSchema,
    output: TabManageOutputSchema,
  },
  'page.read': {
    version: 1,
    input: PageReadInputSchema,
    output: PageReadOutputSchema,
  },
  'page.find': {
    version: 1,
    input: PageFindInputSchema,
    output: PageFindOutputSchema,
  },
  'page.snapshot': {
    version: 1,
    input: PageSnapshotInputSchema,
    output: PageSnapshotOutputSchema,
  },
  'page.screenshot': {
    version: 1,
    input: PageScreenshotInputSchema,
    output: PageScreenshotOutputSchema,
  },
  'page.interact': {
    version: 1,
    input: PageInteractInputSchema,
    output: PageInteractOutputSchema,
  },
  'page.wait': {
    version: 1,
    input: PageWaitInputSchema,
    output: PageWaitOutputSchema,
  },
  'media.transcript': {
    version: 1,
    input: MediaTranscriptInputSchema,
    output: MediaTranscriptOutputSchema,
  },
  'media.control': {
    version: 1,
    input: MediaControlInputSchema,
    output: MediaControlOutputSchema,
  },
} as const satisfies Record<string, CapabilityContract<TSchema, TSchema>>

export type CapabilityId = keyof typeof CapabilitySchemas

type CapabilityContractFor<K extends CapabilityId> = (typeof CapabilitySchemas)[K]

export type CapabilityInput<K extends CapabilityId> = Static<CapabilityContractFor<K>['input']>
export type CapabilityOutput<K extends CapabilityId> = Static<CapabilityContractFor<K>['output']>

export const CapabilityIdSchema = Type.Union(
  (Object.keys(CapabilitySchemas) as CapabilityId[]).map(capability => Type.Literal(capability)),
)

export const CapabilityDescriptorSchema = Type.Object(
  {
    id: CapabilityIdSchema,
    version: CapabilityVersionSchema,
  },
  ExactObjectOptions,
)

export type CapabilityDescriptor = Static<typeof CapabilityDescriptorSchema>

export const CapabilityInvokeRequestSchema = Type.Union([
  Type.Object(
    { capability: Type.Literal('tab.describe'), input: TabDescribeInputSchema },
    ExactObjectOptions,
  ),
  Type.Object(
    { capability: Type.Literal('tab.manage'), input: TabManageInputSchema },
    ExactObjectOptions,
  ),
  Type.Object(
    { capability: Type.Literal('page.read'), input: PageReadInputSchema },
    ExactObjectOptions,
  ),
  Type.Object(
    { capability: Type.Literal('page.find'), input: PageFindInputSchema },
    ExactObjectOptions,
  ),
  Type.Object(
    { capability: Type.Literal('page.snapshot'), input: PageSnapshotInputSchema },
    ExactObjectOptions,
  ),
  Type.Object(
    { capability: Type.Literal('page.screenshot'), input: PageScreenshotInputSchema },
    ExactObjectOptions,
  ),
  Type.Object(
    { capability: Type.Literal('page.interact'), input: PageInteractInputSchema },
    ExactObjectOptions,
  ),
  Type.Object(
    { capability: Type.Literal('page.wait'), input: PageWaitInputSchema },
    ExactObjectOptions,
  ),
  Type.Object(
    { capability: Type.Literal('media.transcript'), input: MediaTranscriptInputSchema },
    ExactObjectOptions,
  ),
  Type.Object(
    { capability: Type.Literal('media.control'), input: MediaControlInputSchema },
    ExactObjectOptions,
  ),
])

export type CapabilityInvokeRequest = Static<typeof CapabilityInvokeRequestSchema>

export const CapabilityInvokeResponseSchema = Type.Union([
  Type.Object(
    { capability: Type.Literal('tab.describe'), output: TabDescribeOutputSchema },
    ExactObjectOptions,
  ),
  Type.Object(
    { capability: Type.Literal('tab.manage'), output: TabManageOutputSchema },
    ExactObjectOptions,
  ),
  Type.Object(
    { capability: Type.Literal('page.read'), output: PageReadOutputSchema },
    ExactObjectOptions,
  ),
  Type.Object(
    { capability: Type.Literal('page.find'), output: PageFindOutputSchema },
    ExactObjectOptions,
  ),
  Type.Object(
    { capability: Type.Literal('page.snapshot'), output: PageSnapshotOutputSchema },
    ExactObjectOptions,
  ),
  Type.Object(
    { capability: Type.Literal('page.screenshot'), output: PageScreenshotOutputSchema },
    ExactObjectOptions,
  ),
  Type.Object(
    { capability: Type.Literal('page.interact'), output: PageInteractOutputSchema },
    ExactObjectOptions,
  ),
  Type.Object(
    { capability: Type.Literal('page.wait'), output: PageWaitOutputSchema },
    ExactObjectOptions,
  ),
  Type.Object(
    { capability: Type.Literal('media.transcript'), output: MediaTranscriptOutputSchema },
    ExactObjectOptions,
  ),
  Type.Object(
    { capability: Type.Literal('media.control'), output: MediaControlOutputSchema },
    ExactObjectOptions,
  ),
])

export type CapabilityInvokeResponse = Static<typeof CapabilityInvokeResponseSchema>
