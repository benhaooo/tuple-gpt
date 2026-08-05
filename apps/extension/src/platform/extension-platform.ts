import type { PlatformConfig } from '@tuple-gpt/chat-vue'
import TabSelector from '../components/TabSelector.vue'
import TabPreview from '../components/TabPreview.vue'
import { useSelectedTabs } from '../composables/useSelectedTabs'
import { backgroundClient } from '../utils/messages'
import { createChromeChatStorage } from './chrome-chat-storage'
import { BrowserAgentClient, createBrowserAgentTools } from '../browser-agent'
import ToolApproval from '@tuple-gpt/chat-vue/components/tools/ToolApproval.vue'

export function createExtensionPlatform(): PlatformConfig {
  const { selectedTabs, clear } = useSelectedTabs()
  const browserClient = new BrowserAgentClient()
  const browserTools = createBrowserAgentTools(browserClient)

  return {
    chatStorage: createChromeChatStorage(),
    InputActions: TabSelector,
    InputPreview: TabPreview,
    toolProviders: [{ id: 'browser-agent', getTools: () => browserTools }],
    interactionRenderers: { 'browser.approval': ToolApproval },
    promptFragments: () => [
      {
        id: 'browser-agent-security',
        version: '2',
        text: [
          'You can inspect and operate ordinary browser tabs with the browser_* tools.',
          'A selected browser.tab resource is a user hint, not a preloaded page snapshot.',
          'Before an interaction, obtain a fresh page snapshot and use its elementRef.',
        ].join('\n'),
      },
    ],
    async openSettings() {
      const response = await backgroundClient.openOptionsPage()
      if (!response.success) {
        throw new Error(response.error)
      }
    },

    async captureTurnResources() {
      const capturedAt = new Date().toISOString()
      return selectedTabs.value.map(tab => ({
        id: `browser-tab:${tab.id}`,
        kind: 'browser.tab',
        title: tab.title,
        uri: tab.url,
        capturedAt,
        metadata: {
          tabId: tab.id,
          windowId: tab.windowId,
          url: tab.url,
        },
      }))
    },

    clearAfterSend() {
      clear()
    },
  }
}
