<script setup lang="ts">
import type { ScrollAreaRootProps } from 'reka-ui'
import type { ComponentPublicInstance, HTMLAttributes } from 'vue'
import { reactiveOmit } from '@vueuse/core'
import { ScrollAreaCorner, ScrollAreaRoot, ScrollAreaViewport } from 'reka-ui'
import { computed, ref } from 'vue'
import { cn } from '#lib/utils'
import ScrollBar from './ScrollBar.vue'

const props = defineProps<
  ScrollAreaRootProps & {
    class?: HTMLAttributes['class']
    viewportClass?: HTMLAttributes['class']
  }
>()

const emit = defineEmits<{
  scroll: [event: Event]
}>()

type ScrollAreaViewportExpose = ComponentPublicInstance & {
  viewportElement?: HTMLElement
}

const delegatedProps = reactiveOmit(props, 'class', 'viewportClass')
const viewportComponentRef = ref<ScrollAreaViewportExpose | null>(null)
const viewportElement = computed(() => viewportComponentRef.value?.viewportElement ?? null)

defineExpose({
  viewportElement,
})
</script>

<template>
  <ScrollAreaRoot
    data-slot="scroll-area"
    v-bind="delegatedProps"
    :class="cn('relative', props.class)"
  >
    <ScrollAreaViewport
      data-slot="scroll-area-viewport"
      :class="
        cn(
          'focus-visible:ring-ring/50 size-full rounded-[inherit] transition-[color,box-shadow] outline-none focus-visible:ring-[3px] focus-visible:outline-1',
          props.viewportClass,
        )
      "
      ref="viewportComponentRef"
      @scroll="emit('scroll', $event)"
    >
      <slot />
    </ScrollAreaViewport>
    <ScrollBar />
    <ScrollAreaCorner />
  </ScrollAreaRoot>
</template>
