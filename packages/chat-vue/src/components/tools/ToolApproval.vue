<template>
  <div class="overflow-hidden rounded-lg border border-amber-500/60 bg-background/90 p-4 shadow-lg">
    <div class="space-y-2">
      <p class="text-sm font-medium text-foreground">需要你的确认</p>
      <p v-if="message" class="text-sm text-muted-foreground">{{ message }}</p>
      <dl v-if="details.length" class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <template v-for="item in details" :key="item.label">
          <dt class="text-muted-foreground">{{ item.label }}</dt>
          <dd class="min-w-0 break-words text-foreground">{{ item.value }}</dd>
        </template>
      </dl>
    </div>

    <div class="mt-4 flex justify-end gap-2">
      <Button variant="outline" :disabled="submitting" @click="submit('deny')">拒绝</Button>
      <Button :disabled="submitting" @click="submit('approve')">允许本次操作</Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { Button } from '@tuple-gpt/ui-vue'

const props = defineProps<{
  interactionId: string
  message?: string
  payload?: unknown
}>()

const emit = defineEmits<{
  (e: 'submit', payload: { interactionId: string; decision: 'approve' | 'deny' }): void
}>()

const submitting = ref(false)
const details = computed(() => {
  if (!props.payload || typeof props.payload !== 'object' || Array.isArray(props.payload)) return []
  return Object.entries(props.payload as Record<string, unknown>)
    .filter(([, value]) => ['string', 'number', 'boolean'].includes(typeof value))
    .slice(0, 8)
    .map(([label, value]) => ({ label, value: String(value) }))
})

function submit(decision: 'approve' | 'deny') {
  if (submitting.value) return
  submitting.value = true
  emit('submit', { interactionId: props.interactionId, decision })
}
</script>
