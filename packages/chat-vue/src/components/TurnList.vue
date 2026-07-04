<template>
  <ScrollArea ref="listRef" class="h-full" @scroll="handleScroll">
    <div class="p-3 space-y-5">
      <TurnBubble
        v-for="turn in turns"
        :key="turn.id"
        :turn="turn"
        :assistant-meta="getAssistantMeta(turn)"
        :actions-disabled="isStreaming"
        @edit-resend="payload => $emit('edit-resend', payload)"
      />
    </div>
  </ScrollArea>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { ChatTurn, Provider } from '@tuple-gpt/chat-core'
import { getContentText } from '@tuple-gpt/chat-core'
import { useStickyAutoScroll } from '#composables/useStickyAutoScroll'
import TurnBubble from './TurnBubble.vue'
import { ScrollArea } from '@tuple-gpt/ui-vue'

const props = withDefaults(
  defineProps<{
    turns: ChatTurn[]
    isStreaming: boolean
    providers?: Provider[]
  }>(),
  {
    providers: () => [],
  },
)

defineEmits<{
  (e: 'edit-resend', payload: { turnId: string; content: string }): void
}>()

const listRef = ref<InstanceType<typeof ScrollArea> | null>(null)
const { handleScroll, scrollToBottomIfNeeded } = useStickyAutoScroll({
  getViewport: () => listRef.value?.viewportElement,
})
const providerNameById = computed(
  () => new Map(props.providers.map(provider => [provider.id, provider.name])),
)

function getAssistantMeta(turn: ChatTurn) {
  const providerName = providerNameById.value.get(turn.providerId) ?? '未知服务商'
  return { model: turn.model, providerName }
}

function getTurnSignature(turn: ChatTurn) {
  const last = turn.messages[turn.messages.length - 1]
  return [
    turn.id,
    turn.status,
    turn.messages.length,
    last ? getContentText(last.content) : '',
  ].join(':')
}

watch(
  () => props.turns.map(getTurnSignature).join('|'),
  () => scrollToBottomIfNeeded(),
)
</script>
