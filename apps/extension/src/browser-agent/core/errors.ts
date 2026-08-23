import * as z from 'zod'
import { JsonValueSchema, type JsonValue } from './common'

const BrowserErrorCodeSchema = z.enum([
  'INVALID_ARGUMENT',
  'TAB_NOT_FOUND',
  'PAGE_UNREACHABLE',
  'RUNTIME_UNAVAILABLE',
  'PAGE_CHANGED',
  'CURSOR_EXPIRED',
  'PERMISSION_DENIED',
  'TIMEOUT',
  'ABORTED',
  'PROTOCOL_MISMATCH',
  'ARTIFACT_NOT_FOUND',
  'ELEMENT_NOT_FOUND',
  'DEBUGGER_BUSY',
  'DEBUGGER_DETACHED',
  'DEBUGGER_UNAVAILABLE',
  'INTERACTION_FAILED',
  'INTERNAL',
])

export type BrowserErrorCode = z.output<typeof BrowserErrorCodeSchema>

export const BrowserErrorSchema = z.strictObject({
  code: BrowserErrorCodeSchema,
  message: z.string().min(1),
  retryable: z.boolean(),
  details: JsonValueSchema.optional(),
})

export interface BrowserError {
  code: BrowserErrorCode
  message: string
  retryable: boolean
  details?: JsonValue
}

export class BrowserCoreError extends Error {
  readonly code: BrowserErrorCode
  readonly retryable: boolean
  readonly details?: JsonValue
  readonly cause?: unknown

  constructor(error: BrowserError, options?: { cause?: unknown }) {
    super(error.message)
    this.name = 'BrowserCoreError'
    this.code = error.code
    this.retryable = error.retryable
    this.details = error.details
    this.cause = options?.cause
  }

  toJSON(): BrowserError {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      ...(this.details === undefined ? {} : { details: this.details }),
    }
  }
}

export function createBrowserError(
  code: BrowserErrorCode,
  message: string,
  options: { retryable?: boolean; details?: BrowserError['details'] } = {},
): BrowserError {
  return {
    code,
    message,
    retryable: options.retryable ?? false,
    ...(options.details === undefined ? {} : { details: options.details }),
  }
}

export function normalizeBrowserError(error: unknown): BrowserError {
  if (error instanceof BrowserCoreError) return error.toJSON()

  return createBrowserError(
    'INTERNAL',
    error instanceof Error ? error.message : 'Unknown browser runtime error',
  )
}
