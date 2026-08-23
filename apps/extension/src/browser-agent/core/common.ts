import * as z from 'zod'

/**
 * Every object schema in this package is strict.
 *
 * These schemas are simultaneously the model-facing tool contract and the
 * extension's RPC wire contract, so an unrecognized key is a bug on either side
 * and must be rejected rather than stripped. `z.strictObject` is what enforces
 * that, and it is also the only object form that keeps
 * `additionalProperties: false` in the JSON Schema projection regardless of
 * conversion direction.
 */

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue }

export const NonEmptyStringSchema = z.string().min(1)

export const JsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(JsonValueSchema),
    z.record(z.string(), JsonValueSchema),
  ]),
)

export const RequestIdSchema = z.string().min(1).max(256)

export const CursorSchema = z.string().min(1).max(4096)

export const TimestampSchema = z.string().min(1).max(64)

export const CapabilityVersionSchema = z.literal(1)

export const PageIdentitySchema = z.strictObject({
  title: z.string(),
  url: z.string().max(65536),
  documentId: NonEmptyStringSchema,
  revision: z.int().min(0),
})

export type PageIdentity = z.output<typeof PageIdentitySchema>

export const TranscriptLanguageSchema = z.strictObject({
  code: NonEmptyStringSchema,
  label: z.string().optional(),
})

export type TranscriptLanguage = z.output<typeof TranscriptLanguageSchema>
