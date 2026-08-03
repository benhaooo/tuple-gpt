import {
  BrowserCoreError,
  createBrowserError,
  normalizeBrowserError,
  type BrowserError,
  type BrowserErrorCode,
} from '@tuple-gpt/browser-core'

export class BrowserAgentError extends BrowserCoreError {
  constructor(
    code: BrowserErrorCode,
    message: string,
    options: { retryable?: boolean; details?: BrowserError['details']; cause?: unknown } = {},
  ) {
    super(createBrowserError(code, message, options), { cause: options.cause })
    this.name = 'BrowserAgentError'
  }
}

export function serializeBrowserAgentError(error: unknown): BrowserError {
  return normalizeBrowserError(error)
}

export function assertRecord(
  value: unknown,
  message = 'Expected an object',
): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BrowserAgentError('INVALID_ARGUMENT', message)
  }
}

export function assertInteger(value: unknown, name: string): asserts value is number {
  if (!Number.isInteger(value)) {
    throw new BrowserAgentError('INVALID_ARGUMENT', `${name} must be an integer`)
  }
}

export function assertString(value: unknown, name: string): asserts value is string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new BrowserAgentError('INVALID_ARGUMENT', `${name} must be a non-empty string`)
  }
}

export async function withTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) throw new BrowserAgentError('ABORTED', 'Browser operation was cancelled')
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  let abortHandler: (() => void) | undefined
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(
      () =>
        reject(
          new BrowserAgentError('TIMEOUT', `Browser operation timed out after ${timeoutMs}ms`, {
            retryable: true,
          }),
        ),
      timeoutMs,
    )
  })
  const aborted = new Promise<never>((_, reject) => {
    if (!signal) return
    abortHandler = () => reject(new BrowserAgentError('ABORTED', 'Browser operation was cancelled'))
    signal.addEventListener('abort', abortHandler, { once: true })
  })
  try {
    return await Promise.race([operation, timeout, aborted])
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId)
    if (signal && abortHandler) signal.removeEventListener('abort', abortHandler)
  }
}
