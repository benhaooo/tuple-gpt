<template>
  <div class="px-3 py-3 overflow-hidden">
    <!-- 动态渲染具体的交互组件 -->
    <component
      :is="interactiveComponent"
      v-if="interactiveComponent && pendingToolCall"
      :interaction-id="pendingToolCall.interactionId"
      :message="pendingToolCall.interactionMessage"
      :payload="pendingToolCall.interactionPayload"
      :result="undefined"
      @submit="handleSubmit"
    />

    <!-- 降级显示：如果没有找到对应的组件 -->
    <div
      v-else
      class="overflow-hidden rounded-lg border-2 border-amber-500/60 bg-amber-500/5 p-4 text-sm text-muted-foreground"
    >
      <p>未知的交互类型: {{ pendingToolCall?.interactionKind }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, type Component } from 'vue'
import { useChat } from '../composables/useChat'
import ToolAskUser from './tools/ToolAskUser.vue'
import ToolApproval from './tools/ToolApproval.vue'
import { usePlatform } from '../composables/usePlatform'

// 注册所有交互式工具组件
const defaultInteractionRenderers: Record<string, Component> = {
  ask_user: ToolAskUser,
  'browser.approval': ToolApproval,
}

export interface PendingToolCall {
  turnId: string
  toolCallId: string
  toolName: string
  arguments: string
  interactionId: string
  interactionKind: string
  interactionMessage?: string
  interactionPayload?: unknown
}

const props = defineProps<{
  pendingToolCall: PendingToolCall | null
}>()

const { resolveInteraction } = useChat()
const platform = usePlatform()

// 获取当前待交互工具对应的组件
const interactiveComponent = computed(() => {
  if (!props.pendingToolCall) return undefined
  return (
    platform.interactionRenderers[props.pendingToolCall.interactionKind] ??
    defaultInteractionRenderers[props.pendingToolCall.interactionKind]
  )
})

function handleSubmit(payload: {
  interactionId: string
  result?: string
  decision?: 'approve' | 'deny'
}) {
  if (!props.pendingToolCall) return
  if (payload.decision === 'approve') {
    void resolveInteraction(props.pendingToolCall.turnId, payload.interactionId, {
      type: 'approve',
    })
    return
  }
  if (payload.decision === 'deny') {
    void resolveInteraction(props.pendingToolCall.turnId, payload.interactionId, {
      type: 'deny',
      error: { code: 'USER_DENIED', message: 'The user denied this action.' },
    })
    return
  }
  void resolveInteraction(props.pendingToolCall.turnId, payload.interactionId, {
    type: 'output',
    output: { parts: [{ type: 'text', text: payload.result ?? '' }] },
  })
}
</script>

<style scoped>
/* 移除了多余的动画，动画在 ToolAskUser 组件中 */
</style>
