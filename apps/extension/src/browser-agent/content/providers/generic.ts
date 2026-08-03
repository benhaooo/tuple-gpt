import { Readability } from '@mozilla/readability'
import type {
  CapabilityProvider,
  PageIdentity,
  PageFindInput,
  PageFindOutput,
  PageReadInput,
  PageReadMode,
  PageReadOutput,
} from '@tuple-gpt/browser-core'
import { BrowserAgentError } from '../../errors'
import type { PageRuntimeContext } from '../capability-registry'
import { TextSnapshotStore } from '../pagination'

interface PageReadSnapshotMetadata {
  page: PageIdentity
  mode: PageReadMode
  capturedAt: string
}

function throwIfAborted(signal: AbortSignal): void {
  if (!signal.aborted) return
  throw new BrowserAgentError('ABORTED', 'Page content extraction was cancelled', {
    retryable: true,
  })
}

function normalizeText(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[\t\f\v ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function prunedDocumentText(document: Document): string {
  const clone = document.cloneNode(true) as Document
  clone
    .querySelectorAll('script, style, noscript, iframe, template, svg, canvas')
    .forEach(element => element.remove())
  return normalizeText(clone.body?.textContent || '')
}

function openShadowText(document: Document): string {
  const chunks: string[] = []
  const visit = (root: Document | ShadowRoot): void => {
    for (const element of root.querySelectorAll('*')) {
      if (!element.shadowRoot) continue
      const text = Array.from(element.shadowRoot.children)
        .map(child => (child as HTMLElement).innerText || child.textContent || '')
        .join('\n')
      if (text.trim()) chunks.push(text)
      visit(element.shadowRoot)
    }
  }
  visit(document)
  return normalizeText(chunks.join('\n'))
}

function cleanedVisibleText(document: Document): string {
  const bodyText = document.body?.innerText || ''
  const shadowText = openShadowText(document)
  return normalizeText(shadowText ? `${bodyText}\n${shadowText}` : bodyText)
}

export class GenericPageReadProvider implements CapabilityProvider<
  PageRuntimeContext,
  'page.read'
> {
  readonly id = 'generic.readability'
  readonly capability = 'page.read' as const
  readonly priority = 10
  private readonly snapshots = new TextSnapshotStore<PageReadSnapshotMetadata>()

  probe(context: PageRuntimeContext): boolean {
    return !!context.document.documentElement
  }

  execute(input: PageReadInput, context: PageRuntimeContext): PageReadOutput {
    throwIfAborted(context.signal)
    let page
    if (input.cursor) {
      page = this.snapshots.page({
        cursor: input.cursor,
        maxChars: input.maxChars,
        page: context.page,
      })
    } else {
      const mode = input.mode ?? 'article'
      const article =
        mode === 'article'
          ? new Readability(context.document.cloneNode(true) as Document).parse()
          : null
      throwIfAborted(context.signal)
      const rawText = normalizeText(
        article?.textContent ||
          (mode === 'visible'
            ? cleanedVisibleText(context.document)
            : prunedDocumentText(context.document)),
      )
      if (!rawText) {
        throw new BrowserAgentError('PAGE_UNREACHABLE', 'The page has no readable content yet', {
          retryable: true,
        })
      }
      page = this.snapshots.page({
        content: rawText,
        maxChars: input.maxChars,
        page: context.page,
        metadata: {
          page: context.page,
          mode,
          capturedAt: new Date().toISOString(),
        },
      })
    }
    return {
      page: page.metadata.page,
      mode: page.metadata.mode,
      snapshotId: page.snapshotId,
      text: page.content,
      capturedAt: page.metadata.capturedAt,
      truncated: page.truncated,
      ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
    }
  }
}

export class GenericPageFindProvider implements CapabilityProvider<
  PageRuntimeContext,
  'page.find'
> {
  readonly id = 'generic.visible-text-search'
  readonly capability = 'page.find' as const
  readonly priority = 10

  probe(context: PageRuntimeContext): boolean {
    return !!context.document.body
  }

  execute(input: PageFindInput, context: PageRuntimeContext): PageFindOutput {
    const query = input.query.trim()
    if (!query) throw new BrowserAgentError('INVALID_ARGUMENT', 'Search query cannot be blank')
    throwIfAborted(context.signal)
    const text = cleanedVisibleText(context.document)
    const haystack = text.toLocaleLowerCase()
    const needle = query.toLocaleLowerCase()
    const limit = input.maxResults ?? 20
    const matches: PageFindOutput['matches'] = []
    let offset = 0
    let total = 0
    while (offset < haystack.length) {
      if (total % 100 === 0) throwIfAborted(context.signal)
      const startOffset = haystack.indexOf(needle, offset)
      if (startOffset === -1) break
      total++
      if (matches.length < limit) {
        const endOffset = startOffset + query.length
        matches.push({
          index: total - 1,
          startOffset,
          endOffset,
          snippet: text.slice(
            Math.max(0, startOffset - 120),
            Math.min(text.length, endOffset + 120),
          ),
        })
      } else {
        break
      }
      offset = startOffset + Math.max(1, needle.length)
    }
    return {
      page: context.page,
      snapshotId: crypto.randomUUID(),
      query,
      matches,
      truncated: total > matches.length,
      capturedAt: new Date().toISOString(),
    }
  }
}
