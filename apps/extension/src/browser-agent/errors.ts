import {
  BrowserCoreError,
  createBrowserError,
  type BrowserError,
  type BrowserErrorCode,
} from './core'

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
