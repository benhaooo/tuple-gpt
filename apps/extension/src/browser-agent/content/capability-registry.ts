import {
  CapabilityRegistry,
  type CapabilityExecutionContext,
  type PageIdentity,
} from '@tuple-gpt/browser-core'

export interface PageRuntimeContext extends CapabilityExecutionContext {
  document: Document
  window: Window
  page: PageIdentity
}

export function createCapabilityRegistry(): CapabilityRegistry<PageRuntimeContext> {
  return new CapabilityRegistry<PageRuntimeContext>()
}
