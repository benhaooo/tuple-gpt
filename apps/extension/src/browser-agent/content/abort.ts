import { BrowserAgentError } from '../errors'

export function throwIfAborted(signal: AbortSignal): void {
  if (!signal.aborted) return
  throw new BrowserAgentError('ABORTED', 'Page capability execution was cancelled', {
    retryable: true,
  })
}

/**
 * The legacy subtitle helpers do not accept an AbortSignal. Race their work
 * against the request signal so a cancelled RPC never waits for a stale
 * network response or publishes its result.
 */
export async function withAbort<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  throwIfAborted(signal)
  let abortHandler: (() => void) | undefined
  const aborted = new Promise<never>((_, reject) => {
    abortHandler = () =>
      reject(
        new BrowserAgentError('ABORTED', 'Page capability execution was cancelled', {
          retryable: true,
        }),
      )
    signal.addEventListener('abort', abortHandler, { once: true })
  })
  try {
    return await Promise.race([operation, aborted])
  } finally {
    if (abortHandler) signal.removeEventListener('abort', abortHandler)
  }
}
