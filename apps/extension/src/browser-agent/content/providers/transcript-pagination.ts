import type {
  MediaTranscriptInput,
  MediaTranscriptOutput,
  PageIdentity,
  TranscriptSegment,
} from '@tuple-gpt/browser-core'
import { BrowserAgentError } from '../../errors'
import { decodeCursor, encodeCursor } from '../pagination'

interface TranscriptSnapshot {
  snapshotId: string
  output: Omit<MediaTranscriptOutput, 'segments' | 'truncated' | 'nextCursor'>
  segments: TranscriptSegment[]
  page: PageIdentity
  filterKey: string
  expiresAt: number
}

const SNAPSHOT_TTL_MS = 5 * 60 * 1_000
const MAX_SNAPSHOTS = 8

export class TranscriptSnapshotStore {
  private readonly snapshots = new Map<string, TranscriptSnapshot>()

  page(
    snapshot: Omit<TranscriptSnapshot, 'expiresAt' | 'filterKey' | 'page'> | undefined,
    input: MediaTranscriptInput,
    page: PageIdentity,
  ): MediaTranscriptOutput {
    const now = Date.now()
    this.prune(now)
    let snapshotId: string
    let startIndex = 0
    let active: TranscriptSnapshot
    if (input.cursor) {
      const decoded = decodeCursor(input.cursor)
      const stored = this.snapshots.get(decoded.snapshotId)
      if (!stored || stored.expiresAt <= now)
        throw new BrowserAgentError('CURSOR_EXPIRED', 'Transcript cursor expired', {
          retryable: true,
        })
      if (stored.page.documentId !== page.documentId || stored.page.revision !== page.revision) {
        throw new BrowserAgentError(
          'PAGE_CHANGED',
          'The video page changed since this cursor was issued',
          {
            retryable: true,
          },
        )
      }
      const requestedFilter = filterKey(input)
      if (requestedFilter !== 'default' && requestedFilter !== stored.filterKey) {
        throw new BrowserAgentError('INVALID_ARGUMENT', 'Transcript cursor filter does not match')
      }
      snapshotId = decoded.snapshotId
      startIndex = decoded.offset
      active = stored
      if (startIndex > active.segments.length) {
        throw new BrowserAgentError('CURSOR_EXPIRED', 'Transcript cursor is invalid', {
          retryable: true,
        })
      }
    } else {
      if (!snapshot) {
        throw new BrowserAgentError(
          'INVALID_ARGUMENT',
          'Transcript data is required when creating a cursor',
        )
      }
      const filtered = filterSegments(snapshot.segments, input)
      const now = Date.now()
      active = {
        ...snapshot,
        page,
        filterKey: filterKey(input),
        segments: filtered,
        expiresAt: now + SNAPSHOT_TTL_MS,
      }
      snapshotId = active.snapshotId
      this.snapshots.set(snapshotId, active)
      while (this.snapshots.size > MAX_SNAPSHOTS) {
        const oldest = this.snapshots.keys().next().value
        if (!oldest) break
        this.snapshots.delete(oldest)
      }
    }
    const maxSegments = input.maxSegments ?? 100
    const segments = active.segments.slice(startIndex, startIndex + maxSegments)
    const nextIndex = startIndex + segments.length
    const truncated = nextIndex < active.segments.length
    return {
      ...active.output,
      segments,
      truncated,
      ...(truncated ? { nextCursor: encodeCursor({ snapshotId, offset: nextIndex }) } : {}),
    }
  }

  private prune(now: number): void {
    for (const [snapshotId, snapshot] of this.snapshots) {
      if (snapshot.expiresAt <= now) this.snapshots.delete(snapshotId)
    }
  }
}

function filterKey(input: MediaTranscriptInput): string {
  if (input.startMs === undefined && input.endMs === undefined) return 'default'
  return `${input.startMs ?? ''}:${input.endMs ?? ''}`
}

function filterSegments(
  segments: TranscriptSegment[],
  input: MediaTranscriptInput,
): TranscriptSegment[] {
  return segments.filter(
    segment =>
      (input.startMs === undefined ||
        segment.endMs === undefined ||
        segment.endMs >= input.startMs) &&
      (input.endMs === undefined || segment.startMs <= input.endMs),
  )
}

export function normalizeTranscriptSegments(segments: TranscriptSegment[]): TranscriptSegment[] {
  return segments
    .flatMap(segment => {
      const text = segment.text.replace(/\s+/g, ' ').trim()
      if (!text || !Number.isFinite(segment.startMs) || segment.startMs < 0) return []
      const startMs = Math.round(segment.startMs)
      const endMs =
        segment.endMs === undefined || !Number.isFinite(segment.endMs)
          ? undefined
          : Math.max(startMs, Math.round(segment.endMs))
      return [{ startMs, ...(endMs === undefined ? {} : { endMs }), text }]
    })
    .sort((left, right) => left.startMs - right.startMs)
}
