import type {
  BrowserListTabsInput,
  BrowserListTabsOutput,
  BrowserArtifactReadOutput,
  BrokerInvokeRequest,
  BrokerInvokeResponse,
  CapabilityId,
  CapabilityInput,
  CapabilityOutput,
  PageDescribeOutput,
} from '@tuple-gpt/browser-core'
import type { ToolBinding } from '@tuple-gpt/ai-core'

export type PageCapabilityId = CapabilityId
export type PageRef = {
  tabId: number
  revision: number
  sessionId: string
  url: string
}

export interface BrowserAgentGateway {
  listTabs(input?: BrowserListTabsInput, signal?: AbortSignal): Promise<BrowserListTabsOutput>
  describePage(tabId: number, signal?: AbortSignal): Promise<PageDescribeOutput>
  invoke(request: BrokerInvokeRequest, signal?: AbortSignal): Promise<BrokerInvokeResponse>
}

export interface BrowserArtifactClient {
  readArtifact(artifactId: string, signal?: AbortSignal): Promise<BrowserArtifactReadOutput>
  disconnect(): void
}

export interface BrowserAgentToolFactory {
  createTools(): ToolBinding[]
}

export interface ArtifactRecord {
  id: string
  type: 'dom_snapshot' | 'accessibility_tree' | 'screenshot' | 'text'
  mimeType: string
  data: string
  createdAt: number
  expiresAt: number
  size: number
  metadata?: Record<string, unknown>
}

export type {
  BrowserListTabsInput,
  BrowserListTabsOutput,
  BrokerInvokeRequest,
  BrokerInvokeResponse,
}
export type { CapabilityInput, CapabilityOutput }
