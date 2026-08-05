import type {
  CapabilityProvider,
  MediaTranscriptInput,
  MediaTranscriptOutput,
} from '@tuple-gpt/browser-core'
import { getYouTubeSubtitles } from '@/utils/subtitles-api'
import { BrowserAgentError } from '../../errors'
import { withAbort } from '../abort'
import type { PageRuntimeContext } from '../capability-registry'
import { normalizeTranscriptSegments, TranscriptSnapshotStore } from './transcript-pagination'

export class YouTubeTranscriptProvider implements CapabilityProvider<
  PageRuntimeContext,
  'media.transcript'
> {
  readonly id = 'youtube.transcript'
  readonly capability = 'media.transcript' as const
  readonly priority = 100
  private readonly snapshots = new TranscriptSnapshotStore()

  probe(context: PageRuntimeContext): boolean {
    const url = new URL(context.page.url)
    const isYouTube = url.hostname === 'youtube.com' || url.hostname.endsWith('.youtube.com')
    return isYouTube && url.pathname === '/watch' && !!url.searchParams.get('v')
  }

  async execute(
    input: MediaTranscriptInput,
    context: PageRuntimeContext,
  ): Promise<MediaTranscriptOutput> {
    if (input.cursor) {
      return this.snapshots.page(undefined, input, context.page)
    }
    const videoId = new URL(context.page.url).searchParams.get('v')
    if (!videoId)
      throw new BrowserAgentError('PAGE_UNREACHABLE', 'Unable to determine YouTube video id', {
        retryable: true,
      })
    const subtitles = await withAbort(getYouTubeSubtitles(videoId, input.language), context.signal)
    const segments = normalizeTranscriptSegments(
      subtitles.map(item => ({
        startMs: item.startTime,
        endMs: item.endTime,
        text: item.text,
      })),
    )
    if (segments.length === 0)
      throw new BrowserAgentError('CAPABILITY_UNSUPPORTED', 'This video has no transcript')
    const language = input.language ?? 'auto'
    return this.snapshots.page(
      {
        snapshotId: crypto.randomUUID(),
        output: {
          page: context.page,
          media: {
            id: videoId,
            kind: 'video',
            title: context.page.title,
            durationMs:
              segments[segments.length - 1].endMs ?? segments[segments.length - 1].startMs,
          },
          language: { code: language },
          availableLanguages: [{ code: language }],
          capturedAt: new Date().toISOString(),
        },
        segments,
      },
      input,
      context.page,
    )
  }
}
