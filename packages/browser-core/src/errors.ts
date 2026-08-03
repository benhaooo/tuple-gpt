import { Type, type Static } from '@sinclair/typebox'
import { ExactObjectOptions, JsonValueSchema, type JsonValue } from './common'

export const BrowserErrorCodes = [
  'INVALID_ARGUMENT',
  'TAB_NOT_FOUND',
  'PAGE_UNREACHABLE',
  'RUNTIME_UNAVAILABLE',
  'CAPABILITY_UNSUPPORTED',
  'CAPABILITY_PROVIDER_CONFLICT',
  'PAGE_CHANGED',
  'CURSOR_EXPIRED',
  'PERMISSION_DENIED',
  'TIMEOUT',
  'ABORTED',
  'PROTOCOL_MISMATCH',
  'PROVIDER_FAILED',
  'PROVIDER_OUTPUT_INVALID',
  'ARTIFACT_NOT_FOUND',
  'ELEMENT_NOT_FOUND',
  'DEBUGGER_BUSY',
  'DEBUGGER_DETACHED',
  'DEBUGGER_UNAVAILABLE',
  'INTERACTION_FAILED',
  'WAIT_TIMEOUT',
  'INTERNAL',
] as const

export const BrowserErrorCodeSchema = Type.Union(BrowserErrorCodes.map(code => Type.Literal(code)))

export type BrowserErrorCode = Static<typeof BrowserErrorCodeSchema>

export const BrowserErrorSchema = Type.Object(
  {
    code: BrowserErrorCodeSchema,
    message: Type.String({ minLength: 1 }),
    retryable: Type.Boolean(),
    details: Type.Optional(JsonValueSchema),
  },
  ExactObjectOptions,
)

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
