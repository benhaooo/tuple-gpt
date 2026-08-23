import * as z from 'zod'
import type { ArtifactRef } from './automation'
import {
  CapabilityDescriptorSchema,
  PageFindInputSchema,
  PageFindOutputSchema,
  PageReadInputSchema,
  PageReadOutputSchema,
} from './capabilities'
import { RequestIdSchema } from './common'
import { BrowserErrorSchema, type BrowserError } from './errors'

export const BrowserRpcChannel = 'tuple-browser-agent'
export const BrowserRpcVersion = 1

function createRequestEnvelopeSchema<TMethod extends string, TPayload extends z.ZodType>(
  method: TMethod,
  payload: TPayload,
) {
  return z.strictObject({
    channel: z.literal(BrowserRpcChannel),
    protocolVersion: z.literal(BrowserRpcVersion),
    requestId: RequestIdSchema,
    method: z.literal(method),
    payload,
  })
}

function createSuccessEnvelopeSchema<TMethod extends string, TData extends z.ZodType>(
  method: TMethod,
  data: TData,
) {
  return z.strictObject({
    channel: z.literal(BrowserRpcChannel),
    protocolVersion: z.literal(BrowserRpcVersion),
    requestId: RequestIdSchema,
    method: z.literal(method),
    ok: z.literal(true),
    data,
  })
}

function createFailureEnvelopeSchema<TMethod extends string>(method: TMethod) {
  return z.strictObject({
    channel: z.literal(BrowserRpcChannel),
    protocolVersion: z.literal(BrowserRpcVersion),
    requestId: RequestIdSchema,
    method: z.literal(method),
    ok: z.literal(false),
    error: BrowserErrorSchema,
  })
}

const PageDescribeInputSchema = z.strictObject({})

/**
 * Only the capability list: page identity comes from `NavigationRegistry` in the background realm,
 * and the envelope's `protocolVersion` already pins the wire version, so a `runtimeVersion` here
 * would be a second copy of the same guard.
 */
const PageDescribeOutputSchema = z.strictObject({
  capabilities: z.array(CapabilityDescriptorSchema),
})

export type PageDescribeOutput = z.output<typeof PageDescribeOutputSchema>

const PageInvokeRequestSchema = z.discriminatedUnion('capability', [
  z.strictObject({ capability: z.literal('page.read'), input: PageReadInputSchema }),
  z.strictObject({ capability: z.literal('page.find'), input: PageFindInputSchema }),
])
export type PageInvokeRequest = z.output<typeof PageInvokeRequestSchema>

const PageInvokeResponseSchema = z.discriminatedUnion('capability', [
  z.strictObject({ capability: z.literal('page.read'), output: PageReadOutputSchema }),
  z.strictObject({ capability: z.literal('page.find'), output: PageFindOutputSchema }),
])
export type PageInvokeResponse = z.output<typeof PageInvokeResponseSchema>

const PageCancelInputSchema = z.strictObject({ targetRequestId: RequestIdSchema })

const PageCancelOutputSchema = z.strictObject({ cancelled: z.boolean() })

/**
 * Declared directly rather than derived from a schema: `browser.api.call` is schema-free per path,
 * so nothing ever validated this shape at runtime and a schema here would be a value no code reads.
 */
export interface BrowserArtifactReadOutput {
  artifact: ArtifactRef
  encoding: 'base64' | 'utf8'
  data: string
}

const BackgroundCancelRequestSchema = createRequestEnvelopeSchema(
  'browser.cancel',
  PageCancelInputSchema,
)

/**
 * The typed-proxy channel. `path` names a method on the background API surface and `args` carries
 * its positional arguments.
 *
 * Deliberately schema-free per path: the API's TypeScript signature is the contract, and the leaf
 * schemas that matter already ran at the tool boundary before the call was made. The bounds here
 * exist only so a hostile sender cannot post an unbounded payload.
 */
const BackgroundApiCallInputSchema = z.strictObject({
  path: z.string().min(1).max(64),
  args: z.array(z.unknown()).max(8),
})

export type BackgroundApiCallInput = z.output<typeof BackgroundApiCallInputSchema>

const BackgroundApiCallRequestSchema = createRequestEnvelopeSchema(
  'browser.api.call',
  BackgroundApiCallInputSchema,
)

export const BackgroundRpcRequestSchema = z.discriminatedUnion('method', [
  BackgroundCancelRequestSchema,
  BackgroundApiCallRequestSchema,
])

export type BackgroundRpcRequest = z.output<typeof BackgroundRpcRequestSchema>

/**
 * A plain union: each method appears twice, once succeeding and once failing, so
 * neither `method` nor `ok` alone discriminates the four options.
 */
export const BackgroundRpcResponseSchema = z.union([
  createSuccessEnvelopeSchema('browser.cancel', PageCancelOutputSchema),
  createFailureEnvelopeSchema('browser.cancel'),
  createSuccessEnvelopeSchema('browser.api.call', z.unknown()),
  createFailureEnvelopeSchema('browser.api.call'),
])

export type BackgroundRpcResponse = z.output<typeof BackgroundRpcResponseSchema>

const ContentDescribeRequestSchema = createRequestEnvelopeSchema(
  'page.describe',
  PageDescribeInputSchema,
)
const ContentInvokeRequestSchema = createRequestEnvelopeSchema(
  'page.invoke',
  PageInvokeRequestSchema,
)
const ContentCancelRequestSchema = createRequestEnvelopeSchema('page.cancel', PageCancelInputSchema)

export const ContentRpcRequestSchema = z.discriminatedUnion('method', [
  ContentDescribeRequestSchema,
  ContentInvokeRequestSchema,
  ContentCancelRequestSchema,
])

export type ContentRpcRequest = z.output<typeof ContentRpcRequestSchema>

/** Plain union for the same reason as `BackgroundRpcResponseSchema`. */
export const ContentRpcResponseSchema = z.union([
  createSuccessEnvelopeSchema('page.describe', PageDescribeOutputSchema),
  createFailureEnvelopeSchema('page.describe'),
  createSuccessEnvelopeSchema('page.invoke', PageInvokeResponseSchema),
  createFailureEnvelopeSchema('page.invoke'),
  createSuccessEnvelopeSchema('page.cancel', PageCancelOutputSchema),
  createFailureEnvelopeSchema('page.cancel'),
])

export type ContentRpcResponse = z.output<typeof ContentRpcResponseSchema>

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
