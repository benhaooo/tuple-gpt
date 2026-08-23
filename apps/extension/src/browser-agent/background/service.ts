import {
  BackgroundRpcRequestSchema,
  BrowserRpcChannel,
  createRpcErrorResponse,
  createRpcSuccessResponse,
  normalizeBrowserError,
  validateSchema,
} from '../core'
import { AccessPolicy } from './access-policy'
import { createBackgroundApi, invokeApiMethod } from './api'
import { ArtifactStore } from './artifact-store'
import { ContentRuntimeClient } from './content-runtime-client'
import { DebuggerSessionManager } from './debugger-session-manager'
import { NavigationRegistry } from './navigation-registry'
import { TabCatalog } from './tab-catalog'

export function registerBrowserAgentService() {
  const navigation = new NavigationRegistry()
  navigation.start()
  const policy = new AccessPolicy()
  const tabs = new TabCatalog(policy)
  const artifacts = new ArtifactStore()
  const debuggerSessions = new DebuggerSessionManager(artifacts)
  const content = new ContentRuntimeClient()
  const api = createBackgroundApi({
    tabs,
    policy,
    navigation,
    content,
    debuggerSessions,
    artifacts,
  })
  const ports = new Set<chrome.runtime.Port>()
  const onConnect = (port: chrome.runtime.Port) => {
    if (port.name !== BrowserRpcChannel) return
    ports.add(port)
    const controllers = new Map<string, AbortController>()
    const reply = (value: unknown) => {
      try {
        port.postMessage(value)
      } catch {
        // The client may have disconnected before this reply; nothing left to deliver it to.
      }
    }
    const onMessage = (message: unknown) => {
      const parsed = validateSchema(BackgroundRpcRequestSchema, message)
      if (!parsed.success) return
      const request = parsed.value
      if (request.method === 'browser.cancel') {
        const controller = controllers.get(request.payload.targetRequestId)
        controller?.abort()
        reply(
          createRpcSuccessResponse(request.method, request.requestId, {
            cancelled: !!controller,
          }),
        )
        return
      }
      // `browser.cancel` returned above, so this is the only method left on the wire.
      const controller = new AbortController()
      controllers.set(request.requestId, controller)
      Promise.resolve(
        invokeApiMethod(api, request.payload.path, request.payload.args, controller.signal),
      )
        .then(data => reply(createRpcSuccessResponse(request.method, request.requestId, data)))
        .catch(error =>
          reply(
            createRpcErrorResponse(request.method, request.requestId, normalizeBrowserError(error)),
          ),
        )
        .finally(() => controllers.delete(request.requestId))
    }
    const onDisconnect = () => {
      for (const controller of controllers.values()) controller.abort()
      controllers.clear()
      ports.delete(port)
      port.onMessage.removeListener(onMessage)
      port.onDisconnect.removeListener(onDisconnect)
    }
    port.onMessage.addListener(onMessage)
    port.onDisconnect.addListener(onDisconnect)
  }
  chrome.runtime.onConnect.addListener(onConnect)
  return {
    artifacts,
    debuggerSessions,
    dispose: () => {
      chrome.runtime.onConnect.removeListener(onConnect)
      for (const port of ports) port.disconnect()
      ports.clear()
      navigation.dispose()
      void debuggerSessions.dispose()
    },
  }
}
