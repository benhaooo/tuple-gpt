import { Type, type Static } from '@sinclair/typebox'
import {
  CapabilityVersionSchema,
  CursorSchema,
  ExactObjectOptions,
  JsonValueSchema,
  NonEmptyStringSchema,
  PageIdentitySchema,
  TimestampSchema,
  TranscriptLanguageSchema,
} from './common'

export const ArtifactKindSchema = Type.Union([
  Type.Literal('dom_snapshot'),
  Type.Literal('accessibility_tree'),
  Type.Literal('screenshot'),
  Type.Literal('text'),
])

export type ArtifactKind = Static<typeof ArtifactKindSchema>

export const ArtifactRefSchema = Type.Object(
  {
    artifactId: NonEmptyStringSchema,
    kind: ArtifactKindSchema,
    mimeType: NonEmptyStringSchema,
    byteLength: Type.Integer({ minimum: 0 }),
    createdAt: TimestampSchema,
    expiresAt: Type.Optional(TimestampSchema),
  },
  ExactObjectOptions,
)

export type ArtifactRef = Static<typeof ArtifactRefSchema>

export const ElementBoundsSchema = Type.Object(
  {
    x: Type.Number(),
    y: Type.Number(),
    width: Type.Number({ minimum: 0 }),
    height: Type.Number({ minimum: 0 }),
  },
  ExactObjectOptions,
)

export type ElementBounds = Static<typeof ElementBoundsSchema>

export const ElementSnapshotSchema = Type.Object(
  {
    elementRef: NonEmptyStringSchema,
    role: Type.Optional(Type.String()),
    name: Type.Optional(Type.String()),
    text: Type.Optional(Type.String()),
    value: Type.Optional(Type.String()),
    description: Type.Optional(Type.String()),
    bounds: Type.Optional(ElementBoundsSchema),
    disabled: Type.Optional(Type.Boolean()),
    focused: Type.Optional(Type.Boolean()),
    selected: Type.Optional(Type.Boolean()),
    checked: Type.Optional(Type.Boolean()),
  },
  ExactObjectOptions,
)

export type ElementSnapshot = Static<typeof ElementSnapshotSchema>

export const TabStatusSchema = Type.Union([
  Type.Literal('loading'),
  Type.Literal('complete'),
  Type.Literal('unloaded'),
])

export const TabDescriptorSchema = Type.Object(
  {
    tabId: Type.Integer({ minimum: 0 }),
    windowId: Type.Integer(),
    title: Type.String(),
    url: Type.String({ maxLength: 65536 }),
    active: Type.Boolean(),
    pinned: Type.Boolean(),
    incognito: Type.Boolean(),
    audible: Type.Optional(Type.Boolean()),
    discarded: Type.Optional(Type.Boolean()),
    status: Type.Optional(TabStatusSchema),
  },
  ExactObjectOptions,
)

export type TabDescriptor = Static<typeof TabDescriptorSchema>

export const AvailableCapabilitySchema = Type.Object(
  {
    id: NonEmptyStringSchema,
    version: CapabilityVersionSchema,
    available: Type.Boolean(),
    reason: Type.Optional(Type.String()),
  },
  ExactObjectOptions,
)

export const TabDescribeInputSchema = Type.Object(
  {
    includeCapabilities: Type.Optional(Type.Boolean()),
  },
  ExactObjectOptions,
)

export type TabDescribeInput = Static<typeof TabDescribeInputSchema>

export const TabDescribeOutputSchema = Type.Object(
  {
    tab: TabDescriptorSchema,
    page: Type.Optional(PageIdentitySchema),
    capabilities: Type.Array(AvailableCapabilitySchema),
  },
  ExactObjectOptions,
)

export type TabDescribeOutput = Static<typeof TabDescribeOutputSchema>

export const TabActivateInputSchema = Type.Object(
  { action: Type.Literal('activate') },
  ExactObjectOptions,
)
export const TabReloadInputSchema = Type.Object(
  {
    action: Type.Literal('reload'),
    bypassCache: Type.Optional(Type.Boolean()),
  },
  ExactObjectOptions,
)
export const TabCreateInputSchema = Type.Object(
  {
    action: Type.Literal('create'),
    url: Type.Optional(Type.String({ minLength: 1, maxLength: 65536 })),
    active: Type.Optional(Type.Boolean()),
  },
  ExactObjectOptions,
)
export const TabCloseInputSchema = Type.Object(
  { action: Type.Literal('close') },
  ExactObjectOptions,
)
export const TabNavigateInputSchema = Type.Object(
  {
    action: Type.Literal('navigate'),
    url: Type.String({ minLength: 1, maxLength: 65536 }),
  },
  ExactObjectOptions,
)
export const TabGoBackInputSchema = Type.Object(
  { action: Type.Literal('go_back') },
  ExactObjectOptions,
)
export const TabGoForwardInputSchema = Type.Object(
  { action: Type.Literal('go_forward') },
  ExactObjectOptions,
)

export const TabManageActionSchemas = [
  TabActivateInputSchema,
  TabReloadInputSchema,
  TabCreateInputSchema,
  TabCloseInputSchema,
  TabNavigateInputSchema,
  TabGoBackInputSchema,
  TabGoForwardInputSchema,
] as const

export const TabManageInputSchema = Type.Union([...TabManageActionSchemas])
export type TabManageInput = Static<typeof TabManageInputSchema>

export const TabManageOutputSchema = Type.Object(
  {
    action: Type.Union([
      Type.Literal('activate'),
      Type.Literal('reload'),
      Type.Literal('create'),
      Type.Literal('close'),
      Type.Literal('navigate'),
      Type.Literal('go_back'),
      Type.Literal('go_forward'),
    ]),
    closed: Type.Boolean(),
    tab: Type.Optional(TabDescriptorSchema),
    createdTabId: Type.Optional(Type.Integer({ minimum: 0 })),
  },
  ExactObjectOptions,
)

export type TabManageOutput = Static<typeof TabManageOutputSchema>

export const PageSnapshotInputSchema = Type.Object(
  {
    format: Type.Optional(Type.Union([Type.Literal('accessibility'), Type.Literal('dom')])),
    includeHidden: Type.Optional(Type.Boolean()),
    cursor: Type.Optional(CursorSchema),
    maxElements: Type.Optional(Type.Integer({ minimum: 1, maximum: 1000 })),
  },
  ExactObjectOptions,
)

export type PageSnapshotInput = Static<typeof PageSnapshotInputSchema>

export const PageSnapshotOutputSchema = Type.Object(
  {
    page: PageIdentitySchema,
    snapshotId: NonEmptyStringSchema,
    format: Type.Union([Type.Literal('accessibility'), Type.Literal('dom')]),
    artifact: ArtifactRefSchema,
    elements: Type.Array(ElementSnapshotSchema),
    capturedAt: TimestampSchema,
    truncated: Type.Boolean(),
    nextCursor: Type.Optional(CursorSchema),
  },
  ExactObjectOptions,
)

export type PageSnapshotOutput = Static<typeof PageSnapshotOutputSchema>

export const ScreenshotFormatSchema = Type.Union([Type.Literal('png'), Type.Literal('jpeg')])

export const ScreenshotClipSchema = Type.Object(
  {
    x: Type.Number(),
    y: Type.Number(),
    width: Type.Number({ exclusiveMinimum: 0 }),
    height: Type.Number({ exclusiveMinimum: 0 }),
    scale: Type.Optional(Type.Number({ exclusiveMinimum: 0, maximum: 4 })),
  },
  ExactObjectOptions,
)

export const PageScreenshotInputSchema = Type.Object(
  {
    fullPage: Type.Optional(Type.Boolean()),
    format: Type.Optional(ScreenshotFormatSchema),
    quality: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
    clip: Type.Optional(ScreenshotClipSchema),
  },
  ExactObjectOptions,
)

export type PageScreenshotInput = Static<typeof PageScreenshotInputSchema>

export const PageScreenshotOutputSchema = Type.Object(
  {
    page: PageIdentitySchema,
    screenshotId: NonEmptyStringSchema,
    artifact: ArtifactRefSchema,
    /**
     * Base64 image bytes. Carried inline so the tool layer can emit an image
     * block directly in its result; the same bytes also live in the artifact
     * store under `artifact.artifactId` for later reads.
     */
    data: NonEmptyStringSchema,
    width: Type.Integer({ minimum: 1 }),
    height: Type.Integer({ minimum: 1 }),
    capturedAt: TimestampSchema,
  },
  ExactObjectOptions,
)

export type PageScreenshotOutput = Static<typeof PageScreenshotOutputSchema>

export const MouseButtonSchema = Type.Union([
  Type.Literal('left'),
  Type.Literal('middle'),
  Type.Literal('right'),
])

export const PageClickElementInputSchema = Type.Object(
  {
    action: Type.Literal('click'),
    elementRef: NonEmptyStringSchema,
    button: Type.Optional(MouseButtonSchema),
    clickCount: Type.Optional(Type.Integer({ minimum: 1, maximum: 3 })),
  },
  ExactObjectOptions,
)
export const PageClickCoordinatesInputSchema = Type.Object(
  {
    action: Type.Literal('click'),
    screenshotId: NonEmptyStringSchema,
    x: Type.Number({ minimum: 0 }),
    y: Type.Number({ minimum: 0 }),
    button: Type.Optional(MouseButtonSchema),
    clickCount: Type.Optional(Type.Integer({ minimum: 1, maximum: 3 })),
  },
  ExactObjectOptions,
)
export const PageHoverElementInputSchema = Type.Object(
  {
    action: Type.Literal('hover'),
    elementRef: NonEmptyStringSchema,
  },
  ExactObjectOptions,
)
export const PageHoverCoordinatesInputSchema = Type.Object(
  {
    action: Type.Literal('hover'),
    screenshotId: NonEmptyStringSchema,
    x: Type.Number({ minimum: 0 }),
    y: Type.Number({ minimum: 0 }),
  },
  ExactObjectOptions,
)
export const PageTypeInputSchema = Type.Object(
  {
    action: Type.Literal('type'),
    elementRef: NonEmptyStringSchema,
    text: Type.String(),
    clear: Type.Optional(Type.Boolean()),
    submit: Type.Optional(Type.Boolean()),
  },
  ExactObjectOptions,
)
export const KeyboardModifierSchema = Type.Union([
  Type.Literal('Alt'),
  Type.Literal('Control'),
  Type.Literal('Meta'),
  Type.Literal('Shift'),
])
export const PagePressKeyInputSchema = Type.Object(
  {
    action: Type.Literal('press_key'),
    key: NonEmptyStringSchema,
    code: Type.Optional(NonEmptyStringSchema),
    elementRef: Type.Optional(NonEmptyStringSchema),
    modifiers: Type.Optional(Type.Array(KeyboardModifierSchema, { uniqueItems: true })),
  },
  ExactObjectOptions,
)
export const PageScrollInputSchema = Type.Object(
  {
    action: Type.Literal('scroll'),
    elementRef: Type.Optional(NonEmptyStringSchema),
    deltaX: Type.Optional(Type.Number()),
    deltaY: Type.Optional(Type.Number()),
  },
  ExactObjectOptions,
)
export const PageSelectInputSchema = Type.Object(
  {
    action: Type.Literal('select'),
    elementRef: NonEmptyStringSchema,
    values: Type.Array(Type.String(), { minItems: 1 }),
  },
  ExactObjectOptions,
)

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

export const PageInteractInputSchema = Type.Union([...PageInteractActionSchemas])
export type PageInteractInput = Static<typeof PageInteractInputSchema>

export const PageInteractOutputSchema = Type.Object(
  {
    page: PageIdentitySchema,
    action: Type.Union([
      Type.Literal('click'),
      Type.Literal('hover'),
      Type.Literal('type'),
      Type.Literal('press_key'),
      Type.Literal('scroll'),
      Type.Literal('select'),
    ]),
    changed: Type.Boolean(),
    elementRef: Type.Optional(NonEmptyStringSchema),
    screenshotId: Type.Optional(NonEmptyStringSchema),
    value: Type.Optional(JsonValueSchema),
  },
  ExactObjectOptions,
)

export type PageInteractOutput = Static<typeof PageInteractOutputSchema>

const WaitTimeoutSchema = Type.Optional(Type.Integer({ minimum: 100, maximum: 60000 }))

export const PageWaitTimeInputSchema = Type.Object(
  {
    condition: Type.Literal('time'),
    delayMs: Type.Integer({ minimum: 0, maximum: 60000 }),
    timeoutMs: WaitTimeoutSchema,
  },
  ExactObjectOptions,
)
export const PageWaitElementInputSchema = Type.Object(
  {
    condition: Type.Literal('element'),
    elementRef: NonEmptyStringSchema,
    state: Type.Union([
      Type.Literal('attached'),
      Type.Literal('visible'),
      Type.Literal('hidden'),
      Type.Literal('enabled'),
      Type.Literal('disabled'),
    ]),
    timeoutMs: WaitTimeoutSchema,
  },
  ExactObjectOptions,
)
export const PageWaitTextInputSchema = Type.Object(
  {
    condition: Type.Literal('text'),
    text: NonEmptyStringSchema,
    state: Type.Optional(Type.Union([Type.Literal('present'), Type.Literal('absent')])),
    timeoutMs: WaitTimeoutSchema,
  },
  ExactObjectOptions,
)
export const PageWaitUrlInputSchema = Type.Object(
  {
    condition: Type.Literal('url'),
    urlPattern: NonEmptyStringSchema,
    timeoutMs: WaitTimeoutSchema,
  },
  ExactObjectOptions,
)
export const PageWaitNetworkIdleInputSchema = Type.Object(
  {
    condition: Type.Literal('network_idle'),
    idleMs: Type.Optional(Type.Integer({ minimum: 100, maximum: 10000 })),
    timeoutMs: WaitTimeoutSchema,
  },
  ExactObjectOptions,
)

export const PageWaitConditionSchemas = [
  PageWaitTimeInputSchema,
  PageWaitElementInputSchema,
  PageWaitTextInputSchema,
  PageWaitUrlInputSchema,
  PageWaitNetworkIdleInputSchema,
] as const

export const PageWaitInputSchema = Type.Union([...PageWaitConditionSchemas])
export type PageWaitInput = Static<typeof PageWaitInputSchema>

export const PageWaitOutputSchema = Type.Object(
  {
    page: PageIdentitySchema,
    condition: Type.Union([
      Type.Literal('time'),
      Type.Literal('element'),
      Type.Literal('text'),
      Type.Literal('url'),
      Type.Literal('network_idle'),
    ]),
    satisfied: Type.Boolean(),
    elapsedMs: Type.Integer({ minimum: 0 }),
  },
  ExactObjectOptions,
)

export type PageWaitOutput = Static<typeof PageWaitOutputSchema>

export const MediaPlayInputSchema = Type.Object(
  { action: Type.Literal('play') },
  ExactObjectOptions,
)
export const MediaPauseInputSchema = Type.Object(
  { action: Type.Literal('pause') },
  ExactObjectOptions,
)
export const MediaSeekInputSchema = Type.Object(
  {
    action: Type.Literal('seek'),
    timeMs: Type.Number({ minimum: 0 }),
  },
  ExactObjectOptions,
)
export const MediaSetVolumeInputSchema = Type.Object(
  {
    action: Type.Literal('set_volume'),
    volume: Type.Number({ minimum: 0, maximum: 1 }),
  },
  ExactObjectOptions,
)
export const MediaMuteInputSchema = Type.Object(
  { action: Type.Literal('mute') },
  ExactObjectOptions,
)
export const MediaUnmuteInputSchema = Type.Object(
  { action: Type.Literal('unmute') },
  ExactObjectOptions,
)
export const MediaSetPlaybackRateInputSchema = Type.Object(
  {
    action: Type.Literal('set_playback_rate'),
    playbackRate: Type.Number({ minimum: 0.25, maximum: 4 }),
  },
  ExactObjectOptions,
)

export const MediaControlActionSchemas = [
  MediaPlayInputSchema,
  MediaPauseInputSchema,
  MediaSeekInputSchema,
  MediaSetVolumeInputSchema,
  MediaMuteInputSchema,
  MediaUnmuteInputSchema,
  MediaSetPlaybackRateInputSchema,
] as const

export const MediaControlInputSchema = Type.Union([...MediaControlActionSchemas])
export type MediaControlInput = Static<typeof MediaControlInputSchema>

export const MediaStateSchema = Type.Object(
  {
    paused: Type.Boolean(),
    currentTimeMs: Type.Number({ minimum: 0 }),
    durationMs: Type.Optional(Type.Number({ minimum: 0 })),
    volume: Type.Number({ minimum: 0, maximum: 1 }),
    muted: Type.Boolean(),
    playbackRate: Type.Number({ exclusiveMinimum: 0 }),
    language: Type.Optional(TranscriptLanguageSchema),
  },
  ExactObjectOptions,
)

export const MediaControlOutputSchema = Type.Object(
  {
    page: PageIdentitySchema,
    action: Type.Union([
      Type.Literal('play'),
      Type.Literal('pause'),
      Type.Literal('seek'),
      Type.Literal('set_volume'),
      Type.Literal('mute'),
      Type.Literal('unmute'),
      Type.Literal('set_playback_rate'),
    ]),
    state: MediaStateSchema,
  },
  ExactObjectOptions,
)

export type MediaState = Static<typeof MediaStateSchema>
export type MediaControlOutput = Static<typeof MediaControlOutputSchema>
