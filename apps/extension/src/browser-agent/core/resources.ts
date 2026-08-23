import * as z from 'zod'
import { JsonValueSchema, NonEmptyStringSchema } from './common'

export const AgentResourceSchema = z.strictObject({
  kind: z.literal('resource'),
  resourceType: z.string().min(1).max(128),
  resourceId: z.string().min(1).max(512),
  title: NonEmptyStringSchema,
  metadata: z.record(z.string(), JsonValueSchema),
  url: z.string().max(65536).optional(),
  icon: z.string().max(65536).optional(),
})

export type AgentResource = z.output<typeof AgentResourceSchema>

export const BrowserTabResourceMetadataSchema = z.strictObject({
  tabId: z.int().min(0),
  windowId: z.int(),
  title: z.string(),
  url: z.string(),
})

export type BrowserTabResourceMetadata = z.output<typeof BrowserTabResourceMetadataSchema>
