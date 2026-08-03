import type { PageIdentity } from '@tuple-gpt/browser-core'
import { BrowserAgentError } from '../errors'

export interface CursorPayload {
  snapshotId: string
  offset: number
}

export interface TextPage<TMetadata = undefined> {
  content: string
  snapshotId: string
  nextCursor?: string
  truncated: boolean
  metadata: TMetadata
}

const DEFAULT_MAX_CHARS = 12_000
const MAX_MAX_CHARS = 32_000
const MIN_MAX_CHARS = 1_000
const SNAPSHOT_TTL_MS = 5 * 60 * 1_000
const MAX_SNAPSHOTS = 8

export function normalizeMaxChars(value: unknown): number {
  if (value === undefined) return DEFAULT_MAX_CHARS
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new BrowserAgentError('INVALID_ARGUMENT', 'maxChars must be a finite number')
  }
  return Math.max(MIN_MAX_CHARS, Math.min(MAX_MAX_CHARS, Math.floor(value)))
}

export function encodeCursor(payload: CursorPayload): string {
  return btoa(JSON.stringify(payload))
}

export function decodeCursor(cursor: string): CursorPayload {
  try {
    const parsed = JSON.parse(atob(cursor)) as Partial<CursorPayload>
    const offset = parsed.offset
    if (
      typeof parsed.snapshotId !== 'string' ||
      parsed.snapshotId.length === 0 ||
      typeof offset !== 'number' ||
      !Number.isInteger(offset) ||
      offset < 0
    ) {
      throw new Error('Invalid cursor payload')
    }
    return { snapshotId: parsed.snapshotId, offset }
  } catch (error) {
    throw new BrowserAgentError('INVALID_ARGUMENT', 'Invalid page cursor', { cause: error })
  }
}

interface TextSnapshot<TMetadata> {
  content: string
  metadata: TMetadata
  page: PageIdentity
  expiresAt: number
}

export interface TextPageRequest<TMetadata> {
  content?: string
  cursor?: string
  maxChars?: unknown
  page: PageIdentity
  metadata?: TMetadata
}

export class TextSnapshotStore<TMetadata = undefined> {
  private readonly snapshots = new Map<string, TextSnapshot<TMetadata>>()

  clear(): void {
    this.snapshots.clear()
  }

  create(content: string, page: PageIdentity, metadata: TMetadata): string {
    const snapshotId = crypto.randomUUID()
    const now = Date.now()
    this.prune(now)
    this.snapshots.set(snapshotId, {
      content,
      metadata,
      page,
      expiresAt: now + SNAPSHOT_TTL_MS,
    })
    while (this.snapshots.size > MAX_SNAPSHOTS) {
      const oldest = this.snapshots.keys().next().value
      if (!oldest) break
      this.snapshots.delete(oldest)
    }
    return snapshotId
  }

  page(request: TextPageRequest<TMetadata>): TextPage<TMetadata> {
    const maxChars = normalizeMaxChars(request.maxChars)
    let snapshotId: string
    let offset = 0
    let snapshot: TextSnapshot<TMetadata>
    const now = Date.now()

    this.prune(now)
    if (request.cursor) {
      const decoded = decodeCursor(request.cursor)
      const stored = this.snapshots.get(decoded.snapshotId)
      if (stored === undefined || stored.expiresAt <= now) {
        throw new BrowserAgentError('CURSOR_EXPIRED', 'The page cursor has expired', {
          retryable: true,
        })
      }
      if (
        stored.page.documentId !== request.page.documentId ||
        stored.page.revision !== request.page.revision
      ) {
        throw new BrowserAgentError(
          'PAGE_CHANGED',
          'The page changed since this cursor was issued',
          {
            retryable: true,
          },
        )
      }
      snapshotId = decoded.snapshotId
      offset = decoded.offset
      snapshot = stored
      if (offset > snapshot.content.length) {
        throw new BrowserAgentError('CURSOR_EXPIRED', 'The page cursor is invalid', {
          retryable: true,
        })
      }
    } else {
      if (typeof request.content !== 'string' || request.metadata === undefined) {
        throw new BrowserAgentError(
          'INVALID_ARGUMENT',
          'Page content and metadata are required when creating a cursor',
        )
      }
      snapshotId = this.create(request.content, request.page, request.metadata)
      snapshot = this.snapshots.get(snapshotId)!
    }

    const nextOffset = Math.min(snapshot.content.length, offset + maxChars)
    const truncated = nextOffset < snapshot.content.length

    return {
      content: snapshot.content.slice(offset, nextOffset),
      snapshotId,
      truncated,
      metadata: snapshot.metadata,
      ...(truncated ? { nextCursor: encodeCursor({ snapshotId, offset: nextOffset }) } : {}),
    }
  }

  private prune(now: number): void {
    for (const [snapshotId, snapshot] of this.snapshots) {
      if (snapshot.expiresAt <= now) this.snapshots.delete(snapshotId)
    }
  }
}
