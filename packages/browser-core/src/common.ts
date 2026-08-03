import { Type, type Static } from '@sinclair/typebox'

export const ExactObjectOptions = { additionalProperties: false } as const

export const NonEmptyStringSchema = Type.String({ minLength: 1 })

export const JsonValueSchema = Type.Recursive(JsonValue =>
  Type.Union([
    Type.String(),
    Type.Number(),
    Type.Boolean(),
    Type.Null(),
    Type.Array(JsonValue),
    Type.Record(Type.String(), JsonValue),
  ]),
)

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue }

export const RequestIdSchema = Type.String({ minLength: 1, maxLength: 256 })

export const CursorSchema = Type.String({ minLength: 1, maxLength: 4096 })

export const TimestampSchema = Type.String({ minLength: 1, maxLength: 64 })

export const CapabilityVersionSchema = Type.Literal(1)

export const PageIdentitySchema = Type.Object(
  {
    title: Type.String(),
    url: Type.String({ maxLength: 65536 }),
    documentId: NonEmptyStringSchema,
    revision: Type.Integer({ minimum: 0 }),
  },
  ExactObjectOptions,
)

export type PageIdentity = Static<typeof PageIdentitySchema>

export const TranscriptLanguageSchema = Type.Object(
  {
    code: NonEmptyStringSchema,
    label: Type.Optional(Type.String()),
  },
  ExactObjectOptions,
)

export type TranscriptLanguage = Static<typeof TranscriptLanguageSchema>
