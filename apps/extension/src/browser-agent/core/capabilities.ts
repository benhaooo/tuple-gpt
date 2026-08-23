import * as z from 'zod'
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
  NonEmptyStringSchema,
  PageIdentitySchema,
  TimestampSchema,
  TranscriptLanguageSchema,
  type PageIdentity,
  type TranscriptLanguage,
} from './common'

export { CapabilityVersionSchema, PageIdentitySchema, TranscriptLanguageSchema }
export type { PageIdentity, TranscriptLanguage }

/**
 * `z.enum` rather than a union of literals: the JSON Schema projection becomes
 * `{type: 'string', enum: [...]}`, which states the legal values plainly to the
 * model. A literal union projects to `anyOf`/`const`, which reads as a much
 * weaker signal and invites invented values.
 */
const PageReadModeSchema = z.enum(['article', 'document', 'visible'])

export type PageReadMode = z.output<typeof PageReadModeSchema>

export const PageReadInputSchema = z.strictObject({
  mode: PageReadModeSchema.optional().describe(
    'How to extract text. "article" strips navigation and boilerplate, "document" takes the full document, "visible" takes only what is currently on screen. Defaults to "article".',
  ),
  frameId: z
    .int()
    .min(0)
    .optional()
    .describe('Read inside this child frame instead of the top document.'),
  cursor: CursorSchema.optional().describe(
    'Resume from a previous read. Pass the `nextCursor` returned when `truncated` was true.',
  ),
  maxChars: z
    .int()
    .min(1000)
    .max(32000)
    .optional()
    .describe(
      'Cap on characters returned per call. Exceeding it sets `truncated` and returns a `nextCursor`.',
    ),
})

export type PageReadInput = z.output<typeof PageReadInputSchema>

export const PageReadOutputSchema = z.strictObject({
  page: PageIdentitySchema,
  mode: PageReadModeSchema,
  snapshotId: NonEmptyStringSchema,
  text: z.string(),
  capturedAt: TimestampSchema,
  truncated: z.boolean(),
  nextCursor: CursorSchema.optional(),
})

export type PageReadOutput = z.output<typeof PageReadOutputSchema>

export const PageFindInputSchema = z.strictObject({
  query: z.string().min(1).max(1000).describe('Text to search for.'),
  frameId: z
    .int()
    .min(0)
    .optional()
    .describe('Search inside this child frame instead of the top document.'),
  maxResults: z
    .int()
    .min(1)
    .max(50)
    .optional()
    .describe('Cap on matches returned. Defaults to a server-chosen limit.'),
})

export type PageFindInput = z.output<typeof PageFindInputSchema>

const PageFindMatchSchema = z.strictObject({
  index: z.int().min(0),
  startOffset: z.int().min(0),
  endOffset: z.int().min(0),
  snippet: z.string(),
})

export type PageFindMatch = z.output<typeof PageFindMatchSchema>

export const PageFindOutputSchema = z.strictObject({
  page: PageIdentitySchema,
  snapshotId: NonEmptyStringSchema,
  query: z.string(),
  matches: z.array(PageFindMatchSchema),
  truncated: z.boolean(),
  capturedAt: TimestampSchema,
})

export type PageFindOutput = z.output<typeof PageFindOutputSchema>

interface CapabilityContract<TInput extends z.ZodType, TOutput extends z.ZodType> {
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
  'media.control': {
    version: 1,
    input: MediaControlInputSchema,
    output: MediaControlOutputSchema,
  },
} as const satisfies Record<string, CapabilityContract<z.ZodType, z.ZodType>>

export type CapabilityId = keyof typeof CapabilitySchemas

const CapabilityIdSchema = z.enum(
  Object.keys(CapabilitySchemas) as [CapabilityId, ...CapabilityId[]],
)

export const CapabilityDescriptorSchema = z.strictObject({
  id: CapabilityIdSchema,
  version: CapabilityVersionSchema,
})

export type CapabilityDescriptor = z.output<typeof CapabilityDescriptorSchema>
