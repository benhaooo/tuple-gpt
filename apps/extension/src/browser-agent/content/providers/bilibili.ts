import type {
  CapabilityProvider,
  MediaTranscriptInput,
  MediaTranscriptOutput,
} from '@tuple-gpt/browser-core'
import {
  getBilibiliAvailableLanguages,
  getBilibiliSubtitlesByUrl,
  getBilibiliVideoInfo,
} from '@/utils/subtitles-api'
import { BrowserAgentError } from '../../errors'
import { withAbort } from '../abort'
import type { PageRuntimeContext } from '../capability-registry'
import { normalizeTranscriptSegments, TranscriptSnapshotStore } from './transcript-pagination'

export class BilibiliTranscriptProvider implements CapabilityProvider<
  PageRuntimeContext,
  'media.transcript'
> {
  readonly id = 'bilibili.transcript'
  readonly capability = 'media.transcript' as const
  readonly priority = 100
  private readonly snapshots = new TranscriptSnapshotStore()

  probe(context: PageRuntimeContext): boolean {
    const url = new URL(context.page.url)
    const isBilibili = url.hostname === 'bilibili.com' || url.hostname.endsWith('.bilibili.com')
    return isBilibili && url.pathname.startsWith('/video/')
  }

  async execute(
    input: MediaTranscriptInput,
    context: PageRuntimeContext,
  ): Promise<MediaTranscriptOutput> {
    if (input.cursor) return this.snapshots.page(undefined, input, context.page)
    const match = new URL(context.page.url).pathname.match(/\/video\/([^/]+)/)
    const videoId = match?.[1]
    if (!videoId)
      throw new BrowserAgentError('PAGE_UNREACHABLE', 'Unable to determine Bilibili video id', {
        retryable: true,
      })
    const video = await withAbort(getBilibiliVideoInfo(videoId), context.signal)
    const languages = await withAbort(getBilibiliAvailableLanguages(video), context.signal)
    const requested = input.language?.toLocaleLowerCase()
    const selected = requested
      ? languages.find(
          item =>
            item.lan.toLocaleLowerCase() === requested ||
            item.lan_doc.toLocaleLowerCase().includes(requested),
        )
      : languages[0]
    if (!selected?.subtitle_url)
      throw new BrowserAgentError(
        'CAPABILITY_UNSUPPORTED',
        'No matching Bilibili transcript is available',
      )
    const subtitles = await withAbort(
      getBilibiliSubtitlesByUrl(selected.subtitle_url),
      context.signal,
    )
    const segments = normalizeTranscriptSegments(
      subtitles.map(item => ({
        startMs: item.startTime,
        endMs: item.endTime,
        text: item.text,
      })),
    )
    if (segments.length === 0)
      throw new BrowserAgentError('CAPABILITY_UNSUPPORTED', 'This video has no transcript')
    return this.snapshots.page(
      {
        snapshotId: crypto.randomUUID(),
        output: {
          page: context.page,
          media: {
            id: videoId,
            kind: 'video',
            title: video.title,
            durationMs:
              segments[segments.length - 1].endMs ?? segments[segments.length - 1].startMs,
          },
          language: { code: selected.lan, label: selected.lan_doc },
          availableLanguages: languages.map(item => ({ code: item.lan, label: item.lan_doc })),
          capturedAt: new Date().toISOString(),
        },
        segments,
      },
      input,
      context.page,
    )
  }
}
