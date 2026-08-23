import * as z from 'zod'
import {
  CapabilityVersionSchema,
  CursorSchema,
  JsonValueSchema,
  NonEmptyStringSchema,
  PageIdentitySchema,
  TimestampSchema,
  TranscriptLanguageSchema,
} from './common'

const ArtifactKindSchema = z.enum(['dom_snapshot', 'accessibility_tree', 'screenshot', 'text'])

export type ArtifactKind = z.output<typeof ArtifactKindSchema>

export const ArtifactRefSchema = z.strictObject({
  artifactId: NonEmptyStringSchema,
  kind: ArtifactKindSchema,
  mimeType: NonEmptyStringSchema,
  byteLength: z.int().min(0),
  createdAt: TimestampSchema,
  expiresAt: TimestampSchema.optional(),
})

export type ArtifactRef = z.output<typeof ArtifactRefSchema>

const ElementBoundsSchema = z.strictObject({
  x: z.number(),
  y: z.number(),
  width: z.number().min(0),
  height: z.number().min(0),
})

export type ElementBounds = z.output<typeof ElementBoundsSchema>

const ElementSnapshotSchema = z.strictObject({
  elementRef: NonEmptyStringSchema,
  role: z.string().optional(),
  name: z.string().optional(),
  text: z.string().optional(),
  value: z.string().optional(),
  description: z.string().optional(),
  bounds: ElementBoundsSchema.optional(),
  disabled: z.boolean().optional(),
  focused: z.boolean().optional(),
  selected: z.boolean().optional(),
  checked: z.boolean().optional(),
})

export type ElementSnapshot = z.output<typeof ElementSnapshotSchema>

const TabStatusSchema = z.enum(['loading', 'complete', 'unloaded'])

const TabDescriptorSchema = z.strictObject({
  tabId: z.int().min(0),
  windowId: z.int(),
  title: z.string(),
  url: z.string().max(65536),
  active: z.boolean(),
  pinned: z.boolean(),
  incognito: z.boolean(),
  audible: z.boolean().optional(),
  discarded: z.boolean().optional(),
  status: TabStatusSchema.optional(),
})

export type TabDescriptor = z.output<typeof TabDescriptorSchema>

const AvailableCapabilitySchema = z.strictObject({
  id: NonEmptyStringSchema,
  version: CapabilityVersionSchema,
  available: z.boolean(),
  reason: z.string().optional(),
})

export const TabDescribeInputSchema = z.strictObject({
  includeCapabilities: z
    .boolean()
    .optional()
    .describe('Also report which capabilities the page supports.'),
})

export type TabDescribeInput = z.output<typeof TabDescribeInputSchema>

export const TabDescribeOutputSchema = z.strictObject({
  tab: TabDescriptorSchema,
  page: PageIdentitySchema.optional(),
  capabilities: z.array(AvailableCapabilitySchema),
})

export type TabDescribeOutput = z.output<typeof TabDescribeOutputSchema>

const TabActivateInputSchema = z.strictObject({ action: z.literal('activate') })
const TabReloadInputSchema = z.strictObject({
  action: z.literal('reload'),
  bypassCache: z.boolean().optional().describe('Reload ignoring the HTTP cache.'),
})
const TabCreateInputSchema = z.strictObject({
  action: z.literal('create'),
  url: z.string().min(1).max(65536).optional().describe('Opens the new tab blank when omitted.'),
  active: z.boolean().optional().describe('Focus the new tab. Defaults to focusing it.'),
})
const TabCloseInputSchema = z.strictObject({ action: z.literal('close') })
const TabNavigateInputSchema = z.strictObject({
  action: z.literal('navigate'),
  url: z.string().min(1).max(65536).describe('Absolute URL to navigate the tab to.'),
})
const TabGoBackInputSchema = z.strictObject({ action: z.literal('go_back') })
const TabGoForwardInputSchema = z.strictObject({ action: z.literal('go_forward') })

export const TabManageActionSchemas = [
  TabActivateInputSchema,
  TabReloadInputSchema,
  TabCreateInputSchema,
  TabCloseInputSchema,
  TabNavigateInputSchema,
  TabGoBackInputSchema,
  TabGoForwardInputSchema,
] as const

export const TabManageInputSchema = z.discriminatedUnion('action', TabManageActionSchemas)
export type TabManageInput = z.output<typeof TabManageInputSchema>

export const TabManageOutputSchema = z.strictObject({
  action: z.enum(['activate', 'reload', 'create', 'close', 'navigate', 'go_back', 'go_forward']),
  closed: z.boolean(),
  tab: TabDescriptorSchema.optional(),
  createdTabId: z.int().min(0).optional(),
})

export type TabManageOutput = z.output<typeof TabManageOutputSchema>

const PageSnapshotFormatSchema = z.enum(['accessibility', 'dom'])

export const PageSnapshotInputSchema = z.strictObject({
  format: PageSnapshotFormatSchema.optional().describe(
    'accessibility: the a11y tree, best for finding interactive elements. dom: the DOM structure.',
  ),
  includeHidden: z.boolean().optional().describe('Include elements hidden from assistive tech.'),
  cursor: CursorSchema.optional().describe(
    'Resumes a truncated snapshot. Pass the nextCursor from the previous result.',
  ),
  maxElements: z
    .int()
    .min(1)
    .max(1000)
    .optional()
    .describe('Caps elements per page of results. Truncated results carry a nextCursor.'),
})

export type PageSnapshotInput = z.output<typeof PageSnapshotInputSchema>

export const PageSnapshotOutputSchema = z.strictObject({
  page: PageIdentitySchema,
  snapshotId: NonEmptyStringSchema,
  format: PageSnapshotFormatSchema,
  artifact: ArtifactRefSchema,
  elements: z.array(ElementSnapshotSchema),
  capturedAt: TimestampSchema,
  truncated: z.boolean(),
  nextCursor: CursorSchema.optional(),
})

export type PageSnapshotOutput = z.output<typeof PageSnapshotOutputSchema>

const ScreenshotFormatSchema = z.enum(['png', 'jpeg'])

const ScreenshotClipSchema = z.strictObject({
  x: z.number(),
  y: z.number(),
  width: z.number().gt(0),
  height: z.number().gt(0),
  scale: z.number().gt(0).max(4).optional(),
})

export const PageScreenshotInputSchema = z.strictObject({
  fullPage: z
    .boolean()
    .optional()
    .describe('Capture the whole scrollable page rather than the viewport.'),
  format: ScreenshotFormatSchema.optional(),
  quality: z.int().min(1).max(100).optional().describe('JPEG quality. Ignored for png.'),
  clip: ScreenshotClipSchema.optional().describe('Capture only this region of the page.'),
})

export type PageScreenshotInput = z.output<typeof PageScreenshotInputSchema>

export const PageScreenshotOutputSchema = z.strictObject({
  page: PageIdentitySchema,
  screenshotId: NonEmptyStringSchema,
  artifact: ArtifactRefSchema,
  /**
   * Base64 image bytes. Carried inline so the tool layer can emit an image
   * block directly in its result; the same bytes also live in the artifact
   * store under `artifact.artifactId` for later reads.
   */
  data: NonEmptyStringSchema,
  width: z.int().min(1),
  height: z.int().min(1),
  capturedAt: TimestampSchema,
})

export type PageScreenshotOutput = z.output<typeof PageScreenshotOutputSchema>

const MouseButtonSchema = z.enum(['left', 'middle', 'right'])

const ElementRefDescription =
  'Element ref from a previous browser_snapshot_page result. Prefer this over coordinates.'
const ScreenshotIdDescription =
  'Screenshot id the coordinates were read from, so a stale screenshot is rejected.'

const PageClickElementInputSchema = z.strictObject({
  action: z.literal('click'),
  elementRef: NonEmptyStringSchema.describe(ElementRefDescription),
  button: MouseButtonSchema.optional(),
  clickCount: z.int().min(1).max(3).optional().describe('2 for a double click.'),
})
const PageClickCoordinatesInputSchema = z.strictObject({
  action: z.literal('click'),
  screenshotId: NonEmptyStringSchema.describe(ScreenshotIdDescription),
  x: z.number().min(0),
  y: z.number().min(0),
  button: MouseButtonSchema.optional(),
  clickCount: z.int().min(1).max(3).optional().describe('2 for a double click.'),
})
const PageHoverElementInputSchema = z.strictObject({
  action: z.literal('hover'),
  elementRef: NonEmptyStringSchema.describe(ElementRefDescription),
})
const PageHoverCoordinatesInputSchema = z.strictObject({
  action: z.literal('hover'),
  screenshotId: NonEmptyStringSchema.describe(ScreenshotIdDescription),
  x: z.number().min(0),
  y: z.number().min(0),
})
const PageTypeInputSchema = z.strictObject({
  action: z.literal('type'),
  elementRef: NonEmptyStringSchema.describe(ElementRefDescription),
  text: z.string(),
  clear: z.boolean().optional().describe('Clear the field before typing.'),
  submit: z.boolean().optional().describe('Press Enter afterwards. This may submit a form.'),
})
const KeyboardModifierSchema = z.enum(['Alt', 'Control', 'Meta', 'Shift'])
const PagePressKeyInputSchema = z.strictObject({
  action: z.literal('press_key'),
  key: NonEmptyStringSchema.describe('Key value, e.g. "Enter", "ArrowDown", "a".'),
  code: NonEmptyStringSchema.optional(),
  elementRef: NonEmptyStringSchema.optional().describe('Focus this element first.'),
  // The TypeBox original carried `uniqueItems: true` here. Zod has no built-in
  // equivalent, and `.refine()` is banned in tool inputs because it vanishes in
  // the JSON Schema projection that MCP and snapshot replay validate against.
  // Dropped rather than faked: modifiers are idempotent, so ["Control",
  // "Control"] behaves identically to ["Control"].
  modifiers: z.array(KeyboardModifierSchema).optional(),
})
const PageScrollInputSchema = z.strictObject({
  action: z.literal('scroll'),
  elementRef: NonEmptyStringSchema.optional().describe(
    'Scroll this element, or the page if absent.',
  ),
  deltaX: z.number().optional(),
  deltaY: z.number().optional().describe('Positive scrolls down.'),
})
const PageSelectInputSchema = z.strictObject({
  action: z.literal('select'),
  elementRef: NonEmptyStringSchema.describe(ElementRefDescription),
  values: z.array(z.string()).min(1).describe('Option values to select.'),
})

export const PageInteractActionSchemas = [
  PageClickElementInputSchema,
  PageClickCoordinatesInputSchema,
  PageHoverElementInputSchema,
  PageHoverCoordinatesInputSchema,
  PageTypeInputSchema,
  PagePressKeyInputSchema,
  PageScrollInputSchema,
  PageSelectInputSchema,
] as const

/**
 * A plain union, not a discriminated one: `click` and `hover` each have two
 * variants (element-addressed and coordinate-addressed), so `action` alone does
 * not select a single member.
 */
export const PageInteractInputSchema = z.union(PageInteractActionSchemas)
export type PageInteractInput = z.output<typeof PageInteractInputSchema>

export const PageInteractOutputSchema = z.strictObject({
  page: PageIdentitySchema,
  action: z.enum(['click', 'hover', 'type', 'press_key', 'scroll', 'select']),
  changed: z.boolean(),
  elementRef: NonEmptyStringSchema.optional(),
  screenshotId: NonEmptyStringSchema.optional(),
  value: JsonValueSchema.optional(),
})

export type PageInteractOutput = z.output<typeof PageInteractOutputSchema>

const WaitTimeoutSchema = z
  .int()
  .min(100)
  .max(60000)
  .optional()
  .describe('Give up after this many milliseconds.')

const PageWaitTimeInputSchema = z.strictObject({
  condition: z.literal('time'),
  delayMs: z.int().min(0).max(60000),
  timeoutMs: WaitTimeoutSchema,
})
const PageWaitElementInputSchema = z.strictObject({
  condition: z.literal('element'),
  elementRef: NonEmptyStringSchema.describe(ElementRefDescription),
  state: z.enum(['attached', 'visible', 'hidden', 'enabled', 'disabled']),
  timeoutMs: WaitTimeoutSchema,
})
const PageWaitTextInputSchema = z.strictObject({
  condition: z.literal('text'),
  text: NonEmptyStringSchema,
  state: z.enum(['present', 'absent']).optional(),
  timeoutMs: WaitTimeoutSchema,
})
const PageWaitUrlInputSchema = z.strictObject({
  condition: z.literal('url'),
  urlPattern: NonEmptyStringSchema,
  timeoutMs: WaitTimeoutSchema,
})
const PageWaitNetworkIdleInputSchema = z.strictObject({
  condition: z.literal('network_idle'),
  idleMs: z.int().min(100).max(10000).optional().describe('Quiet period that counts as idle.'),
  timeoutMs: WaitTimeoutSchema,
})

export const PageWaitConditionSchemas = [
  PageWaitTimeInputSchema,
  PageWaitElementInputSchema,
  PageWaitTextInputSchema,
  PageWaitUrlInputSchema,
  PageWaitNetworkIdleInputSchema,
] as const

export const PageWaitInputSchema = z.discriminatedUnion('condition', PageWaitConditionSchemas)
export type PageWaitInput = z.output<typeof PageWaitInputSchema>

export const PageWaitOutputSchema = z.strictObject({
  page: PageIdentitySchema,
  condition: z.enum(['time', 'element', 'text', 'url', 'network_idle']),
  satisfied: z.boolean(),
  elapsedMs: z.int().min(0),
})

export type PageWaitOutput = z.output<typeof PageWaitOutputSchema>

const MediaPlayInputSchema = z.strictObject({ action: z.literal('play') })
const MediaPauseInputSchema = z.strictObject({ action: z.literal('pause') })
const MediaSeekInputSchema = z.strictObject({
  action: z.literal('seek'),
  timeMs: z.number().min(0).describe('Absolute position to seek to.'),
})
const MediaSetVolumeInputSchema = z.strictObject({
  action: z.literal('set_volume'),
  volume: z.number().min(0).max(1),
})
const MediaMuteInputSchema = z.strictObject({ action: z.literal('mute') })
const MediaUnmuteInputSchema = z.strictObject({ action: z.literal('unmute') })
const MediaSetPlaybackRateInputSchema = z.strictObject({
  action: z.literal('set_playback_rate'),
  playbackRate: z.number().min(0.25).max(4),
})

export const MediaControlActionSchemas = [
  MediaPlayInputSchema,
  MediaPauseInputSchema,
  MediaSeekInputSchema,
  MediaSetVolumeInputSchema,
  MediaMuteInputSchema,
  MediaUnmuteInputSchema,
  MediaSetPlaybackRateInputSchema,
] as const

export const MediaControlInputSchema = z.discriminatedUnion('action', MediaControlActionSchemas)
export type MediaControlInput = z.output<typeof MediaControlInputSchema>

const MediaStateSchema = z.strictObject({
  paused: z.boolean(),
  currentTimeMs: z.number().min(0),
  durationMs: z.number().min(0).optional(),
  volume: z.number().min(0).max(1),
  muted: z.boolean(),
  playbackRate: z.number().gt(0),
  language: TranscriptLanguageSchema.optional(),
})

export const MediaControlOutputSchema = z.strictObject({
  page: PageIdentitySchema,
  action: z.enum(['play', 'pause', 'seek', 'set_volume', 'mute', 'unmute', 'set_playback_rate']),
  state: MediaStateSchema,
})

export type MediaState = z.output<typeof MediaStateSchema>
export type MediaControlOutput = z.output<typeof MediaControlOutputSchema>
