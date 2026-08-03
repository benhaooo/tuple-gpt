import { BrowserRpcVersion } from '@tuple-gpt/browser-core'
import { registerPageCapabilityRuntime } from './runtime'

const RUNTIME_MARKER = '__tupleGptBrowserAgentContentRuntime__'
interface RuntimeRegistration {
  protocolVersion: number
  dispose: () => void
}
const runtimeGlobal = globalThis as typeof globalThis & {
  [RUNTIME_MARKER]?: RuntimeRegistration
}
const existing = runtimeGlobal[RUNTIME_MARKER]

if (!existing || existing.protocolVersion !== BrowserRpcVersion) {
  existing?.dispose()
  runtimeGlobal[RUNTIME_MARKER] = {
    protocolVersion: BrowserRpcVersion,
    dispose: registerPageCapabilityRuntime(),
  }
}
