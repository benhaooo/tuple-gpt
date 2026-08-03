import { Type, type Static, type TSchema } from '@sinclair/typebox'
import {
  ArtifactRefSchema,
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
  CapabilityDescriptorSchema,
  MediaTranscriptInputSchema,
  MediaTranscriptOutputSchema,
  PageFindInputSchema,
  PageFindOutputSchema,
  PageIdentitySchema,
  PageReadInputSchema,
  PageReadOutputSchema,
} from './capabilities'
import { ExactObjectOptions, RequestIdSchema } from './common'
import { BrowserErrorSchema, type BrowserError } from './errors'
import {
  BrowserListTabsInputSchema,
  BrowserListTabsOutputSchema,
  BrowserTabTargetSchema,
} from './tools'

export const BrowserRpcChannel = 'tuple-browser-agent'
export const BrowserRpcVersion = 1

function createRequestEnvelopeSchema<TMethod extends string, TPayload extends TSchema>(
  method: TMethod,
  payload: TPayload,
) {
  return Type.Object(
    {
      channel: Type.Literal(BrowserRpcChannel),
      protocolVersion: Type.Literal(BrowserRpcVersion),
      requestId: RequestIdSchema,
      method: Type.Literal(method),
      payload,
    },
    ExactObjectOptions,
  )
}

function createSuccessEnvelopeSchema<TMethod extends string, TData extends TSchema>(
  method: TMethod,
  data: TData,
) {
  return Type.Object(
    {
      channel: Type.Literal(BrowserRpcChannel),
      protocolVersion: Type.Literal(BrowserRpcVersion),
      requestId: RequestIdSchema,
      method: Type.Literal(method),
      ok: Type.Literal(true),
      data,
    },
    ExactObjectOptions,
  )
}

function createFailureEnvelopeSchema<TMethod extends string>(method: TMethod) {
  return Type.Object(
    {
      channel: Type.Literal(BrowserRpcChannel),
      protocolVersion: Type.Literal(BrowserRpcVersion),
      requestId: RequestIdSchema,
      method: Type.Literal(method),
      ok: Type.Literal(false),
      error: BrowserErrorSchema,
    },
    ExactObjectOptions,
  )
}

function createBrokerInvokeRequestSchema<TCapability extends string, TInput extends TSchema>(
  capability: TCapability,
  input: TInput,
) {
  return Type.Object(
    {
      tabId: BrowserTabTargetSchema.properties.tabId,
      expectedDocumentId: BrowserTabTargetSchema.properties.expectedDocumentId,
      expectedRevision: BrowserTabTargetSchema.properties.expectedRevision,
      capability: Type.Literal(capability),
      input,
    },
    ExactObjectOptions,
  )
}

function createBrokerInvokeResponseSchema<TCapability extends string, TOutput extends TSchema>(
  capability: TCapability,
  output: TOutput,
) {
  return Type.Object(
    {
      tabId: Type.Integer({ minimum: 0 }),
      capability: Type.Literal(capability),
      output,
    },
    ExactObjectOptions,
  )
}

export const BrokerInvokeRequestSchema = Type.Union([
  createBrokerInvokeRequestSchema('tab.describe', TabDescribeInputSchema),
  createBrokerInvokeRequestSchema('tab.manage', TabManageInputSchema),
  createBrokerInvokeRequestSchema('page.read', PageReadInputSchema),
  createBrokerInvokeRequestSchema('page.find', PageFindInputSchema),
  createBrokerInvokeRequestSchema('page.snapshot', PageSnapshotInputSchema),
  createBrokerInvokeRequestSchema('page.screenshot', PageScreenshotInputSchema),
  createBrokerInvokeRequestSchema('page.interact', PageInteractInputSchema),
  createBrokerInvokeRequestSchema('page.wait', PageWaitInputSchema),
  createBrokerInvokeRequestSchema('media.transcript', MediaTranscriptInputSchema),
  createBrokerInvokeRequestSchema('media.control', MediaControlInputSchema),
])

export type BrokerInvokeRequest = Static<typeof BrokerInvokeRequestSchema>

export const BrokerInvokeResponseSchema = Type.Union([
  createBrokerInvokeResponseSchema('tab.describe', TabDescribeOutputSchema),
  createBrokerInvokeResponseSchema('tab.manage', TabManageOutputSchema),
  createBrokerInvokeResponseSchema('page.read', PageReadOutputSchema),
  createBrokerInvokeResponseSchema('page.find', PageFindOutputSchema),
  createBrokerInvokeResponseSchema('page.snapshot', PageSnapshotOutputSchema),
  createBrokerInvokeResponseSchema('page.screenshot', PageScreenshotOutputSchema),
  createBrokerInvokeResponseSchema('page.interact', PageInteractOutputSchema),
  createBrokerInvokeResponseSchema('page.wait', PageWaitOutputSchema),
  createBrokerInvokeResponseSchema('media.transcript', MediaTranscriptOutputSchema),
  createBrokerInvokeResponseSchema('media.control', MediaControlOutputSchema),
])

export type BrokerInvokeResponse = Static<typeof BrokerInvokeResponseSchema>

export const PageDescribeInputSchema = Type.Object({}, ExactObjectOptions)

export const PageDescribeOutputSchema = Type.Object(
  {
    runtimeVersion: Type.Literal(BrowserRpcVersion),
    page: PageIdentitySchema,
    capabilities: Type.Array(CapabilityDescriptorSchema),
  },
  ExactObjectOptions,
)

export type PageDescribeOutput = Static<typeof PageDescribeOutputSchema>

export const PageInvokeRequestSchema = Type.Union([
  Type.Object(
    { capability: Type.Literal('page.read'), input: PageReadInputSchema },
    ExactObjectOptions,
  ),
  Type.Object(
    { capability: Type.Literal('page.find'), input: PageFindInputSchema },
    ExactObjectOptions,
  ),
  Type.Object(
    { capability: Type.Literal('media.transcript'), input: MediaTranscriptInputSchema },
    ExactObjectOptions,
  ),
])
export type PageInvokeRequest = Static<typeof PageInvokeRequestSchema>

export const PageInvokeResponseSchema = Type.Union([
  Type.Object(
    { capability: Type.Literal('page.read'), output: PageReadOutputSchema },
    ExactObjectOptions,
  ),
  Type.Object(
    { capability: Type.Literal('page.find'), output: PageFindOutputSchema },
    ExactObjectOptions,
  ),
  Type.Object(
    { capability: Type.Literal('media.transcript'), output: MediaTranscriptOutputSchema },
    ExactObjectOptions,
  ),
])
export type PageInvokeResponse = Static<typeof PageInvokeResponseSchema>

export const PageCancelInputSchema = Type.Object(
  { targetRequestId: RequestIdSchema },
  ExactObjectOptions,
)

export const PageCancelOutputSchema = Type.Object({ cancelled: Type.Boolean() }, ExactObjectOptions)

export type PageCancelInput = Static<typeof PageCancelInputSchema>
export type PageCancelOutput = Static<typeof PageCancelOutputSchema>

export const BrowserArtifactReadInputSchema = Type.Object(
  { artifactId: Type.String({ minLength: 1, maxLength: 256 }) },
  ExactObjectOptions,
)
export const BrowserArtifactReadOutputSchema = Type.Object(
  {
    artifact: ArtifactRefSchema,
    encoding: Type.Union([Type.Literal('base64'), Type.Literal('utf8')]),
    data: Type.String(),
  },
  ExactObjectOptions,
)
export type BrowserArtifactReadInput = Static<typeof BrowserArtifactReadInputSchema>
export type BrowserArtifactReadOutput = Static<typeof BrowserArtifactReadOutputSchema>

const BackgroundListTabsRequestSchema = createRequestEnvelopeSchema(
  'browser.tabs.list',
  BrowserListTabsInputSchema,
)
const BackgroundInvokeRequestSchema = createRequestEnvelopeSchema(
  'browser.page.invoke',
  BrokerInvokeRequestSchema,
)
const BackgroundArtifactReadRequestSchema = createRequestEnvelopeSchema(
  'browser.artifact.read',
  BrowserArtifactReadInputSchema,
)
const BackgroundCancelRequestSchema = createRequestEnvelopeSchema(
  'browser.cancel',
  PageCancelInputSchema,
)

export const BackgroundRpcRequestSchema = Type.Union([
  BackgroundListTabsRequestSchema,
  BackgroundInvokeRequestSchema,
  BackgroundArtifactReadRequestSchema,
  BackgroundCancelRequestSchema,
])

export type BackgroundRpcRequest = Static<typeof BackgroundRpcRequestSchema>

const BackgroundListTabsSuccessSchema = createSuccessEnvelopeSchema(
  'browser.tabs.list',
  BrowserListTabsOutputSchema,
)
const BackgroundInvokeSuccessSchema = createSuccessEnvelopeSchema(
  'browser.page.invoke',
  BrokerInvokeResponseSchema,
)
const BackgroundArtifactReadSuccessSchema = createSuccessEnvelopeSchema(
  'browser.artifact.read',
  BrowserArtifactReadOutputSchema,
)
const BackgroundCancelSuccessSchema = createSuccessEnvelopeSchema(
  'browser.cancel',
  PageCancelOutputSchema,
)

export const BackgroundRpcResponseSchema = Type.Union([
  BackgroundListTabsSuccessSchema,
  createFailureEnvelopeSchema('browser.tabs.list'),
  BackgroundInvokeSuccessSchema,
  createFailureEnvelopeSchema('browser.page.invoke'),
  BackgroundArtifactReadSuccessSchema,
  createFailureEnvelopeSchema('browser.artifact.read'),
  BackgroundCancelSuccessSchema,
  createFailureEnvelopeSchema('browser.cancel'),
])

export type BackgroundRpcResponse = Static<typeof BackgroundRpcResponseSchema>

const ContentDescribeRequestSchema = createRequestEnvelopeSchema(
  'page.describe',
  PageDescribeInputSchema,
)
const ContentInvokeRequestSchema = createRequestEnvelopeSchema(
  'page.invoke',
  PageInvokeRequestSchema,
)
const ContentCancelRequestSchema = createRequestEnvelopeSchema('page.cancel', PageCancelInputSchema)

export const ContentRpcRequestSchema = Type.Union([
  ContentDescribeRequestSchema,
  ContentInvokeRequestSchema,
  ContentCancelRequestSchema,
])

export type ContentRpcRequest = Static<typeof ContentRpcRequestSchema>

export const ContentRpcResponseSchema = Type.Union([
  createSuccessEnvelopeSchema('page.describe', PageDescribeOutputSchema),
  createFailureEnvelopeSchema('page.describe'),
  createSuccessEnvelopeSchema('page.invoke', PageInvokeResponseSchema),
  createFailureEnvelopeSchema('page.invoke'),
  createSuccessEnvelopeSchema('page.cancel', PageCancelOutputSchema),
  createFailureEnvelopeSchema('page.cancel'),
])

export type ContentRpcResponse = Static<typeof ContentRpcResponseSchema>

export interface BackgroundRpcContract {
  'browser.tabs.list': {
    request: Static<typeof BrowserListTabsInputSchema>
    response: Static<typeof BrowserListTabsOutputSchema>
  }
  'browser.page.invoke': {
    request: BrokerInvokeRequest
    response: BrokerInvokeResponse
  }
  'browser.artifact.read': {
    request: BrowserArtifactReadInput
    response: BrowserArtifactReadOutput
  }
  'browser.cancel': {
    request: PageCancelInput
    response: PageCancelOutput
  }
}

export interface ContentRpcContract {
  'page.describe': {
    request: Static<typeof PageDescribeInputSchema>
    response: PageDescribeOutput
  }
  'page.invoke': {
    request: PageInvokeRequest
    response: PageInvokeResponse
  }
  'page.cancel': {
    request: Static<typeof PageCancelInputSchema>
    response: Static<typeof PageCancelOutputSchema>
  }
}

export type RpcRequestOf<TContract, TMethod extends keyof TContract> = TContract[TMethod] extends {
  request: infer TRequest
}
  ? TRequest
  : never

export type RpcResponseOf<TContract, TMethod extends keyof TContract> = TContract[TMethod] extends {
  response: infer TResponse
}
  ? TResponse
  : never

export function createRpcRequest<TMethod extends string, TPayload>(
  method: TMethod,
  payload: TPayload,
  requestId: string,
) {
  return {
    channel: BrowserRpcChannel,
    protocolVersion: BrowserRpcVersion,
    requestId,
    method,
    payload,
  } as const
}

export function createRpcSuccessResponse<TMethod extends string, TData>(
  method: TMethod,
  requestId: string,
  data: TData,
) {
  return {
    channel: BrowserRpcChannel,
    protocolVersion: BrowserRpcVersion,
    requestId,
    method,
    ok: true,
    data,
  } as const
}

export function createRpcErrorResponse<TMethod extends string>(
  method: TMethod,
  requestId: string,
  error: BrowserError,
) {
  return {
    channel: BrowserRpcChannel,
    protocolVersion: BrowserRpcVersion,
    requestId,
    method,
    ok: false,
    error,
  } as const
}
