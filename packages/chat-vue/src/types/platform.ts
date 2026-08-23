import type { Component } from 'vue'
import type { ToolProvider } from '@tuple-gpt/ai-core'
import type { AgentResource, ChatStorage } from '@tuple-gpt/chat-core'

export interface SystemPromptFragment {
  id: string
  version: string
  text: string
}

export interface ChatHost {
  /** 聊天数据存储适配器，由宿主平台决定落到 Chrome storage、IndexedDB、SQLite 等。 */
  chatStorage: ChatStorage
  /** 渲染在输入框左下角的操作按钮区域（如 tab 选择器） */
  InputActions?: Component
  /** 渲染在输入框上方的附件预览区域（如已选 tab 列表） */
  InputPreview?: Component
  /** 打开平台或插件配置页 */
  openSettings?: () => Promise<void> | void
  /** Host-owned tools that are always available to the Agent. */
  toolProviders: ToolProvider[]
  promptFragments: () => SystemPromptFragment[]
  interactionRenderers: Record<string, Component>
  /** Capture lightweight live-resource hints for the next turn. */
  captureTurnResources?: () => Promise<AgentResource[]>
  /** 发送成功后调用，清理平台状态（如清空已选 tab） */
  clearAfterSend?: () => void
}

export type PlatformConfig = ChatHost
