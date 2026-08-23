import { nextTick, ref } from 'vue'

interface UseStickyAutoScrollOptions {
  getViewport: () => HTMLElement | null | undefined
  resumeThreshold?: number
}

export function useStickyAutoScroll({
  getViewport,
  resumeThreshold = 48,
}: UseStickyAutoScrollOptions) {
  const shouldAutoScroll = ref(true)
  const lastScrollTop = ref(0)

  function isNearBottom(viewport: HTMLElement) {
    const distanceToBottom = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight
    return distanceToBottom <= resumeThreshold
  }

  function handleScroll(event: Event) {
    const viewport =
      event.currentTarget instanceof HTMLElement ? event.currentTarget : getViewport()
    if (!viewport) return

    const nextScrollTop = viewport.scrollTop
    const isScrollingUp = nextScrollTop < lastScrollTop.value
    lastScrollTop.value = nextScrollTop

    if (isScrollingUp) {
      shouldAutoScroll.value = false
      return
    }

    if (isNearBottom(viewport)) {
      shouldAutoScroll.value = true
    }
  }

  function scrollToBottom() {
    nextTick(() => {
      const viewport = getViewport()
      if (!viewport) return

      viewport.scrollTop = viewport.scrollHeight
      lastScrollTop.value = viewport.scrollTop
      shouldAutoScroll.value = true
    })
  }

  function scrollToBottomIfNeeded() {
    if (shouldAutoScroll.value) {
      scrollToBottom()
    }
  }

  return {
    handleScroll,
    scrollToBottom,
    scrollToBottomIfNeeded,
    shouldAutoScroll,
  }
}
