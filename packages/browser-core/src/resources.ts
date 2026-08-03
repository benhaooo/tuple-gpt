import { Type, type Static } from '@sinclair/typebox'
import { ExactObjectOptions, JsonValueSchema, NonEmptyStringSchema } from './common'

export const AgentResourceSchema = Type.Object(
  {
    kind: Type.Literal('resource'),
    resourceType: Type.String({ minLength: 1, maxLength: 128 }),
    resourceId: Type.String({ minLength: 1, maxLength: 512 }),
    title: NonEmptyStringSchema,
    metadata: Type.Record(Type.String(), JsonValueSchema),
    url: Type.Optional(Type.String({ maxLength: 65536 })),
    icon: Type.Optional(Type.String({ maxLength: 65536 })),
  },
  ExactObjectOptions,
)

export type AgentResource = Static<typeof AgentResourceSchema>

export const BrowserTabResourceMetadataSchema = Type.Object(
  {
    tabId: Type.Integer({ minimum: 0 }),
    windowId: Type.Integer(),
    title: Type.String(),
    url: Type.String(),
  },
  ExactObjectOptions,
)

export type BrowserTabResourceMetadata = Static<typeof BrowserTabResourceMetadataSchema>
