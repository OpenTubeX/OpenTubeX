import { onBeforeUnmount, onMounted, ref } from 'vue'

import { isRendered } from '../helpers/rendered'

/** @type {ResizeObserver | null} */
let sharedChannelResizeObserver = null
/** @type {WeakMap<Element, Set<() => void>>} */
const channelResizeHandlers = new WeakMap()

export function observeChannelResize(element, handler) {
  sharedChannelResizeObserver ??= new ResizeObserver((entries) => {
    const pending = new Set()
    for (const entry of entries) {
      const handlers = channelResizeHandlers.get(entry.target)
      if (handlers) {
        for (const callback of handlers) pending.add(callback)
      }
    }
    for (const callback of pending) callback()
  })
  let handlers = channelResizeHandlers.get(element)
  if (!handlers) {
    handlers = new Set()
    channelResizeHandlers.set(element, handlers)
    sharedChannelResizeObserver.observe(element)
  }
  handlers.add(handler)
}

export function unobserveChannelResize(element, handler) {
  const handlers = channelResizeHandlers.get(element)
  if (!handlers) return
  handlers.delete(handler)
  if (handlers.size === 0) {
    channelResizeHandlers.delete(element)
    sharedChannelResizeObserver?.unobserve(element)
  }
}

/**
 * Whether the second item of a channel card's metadata line wraps, where a dot before it would stray.
 * @param {import('vue').Ref<HTMLElement | null>} metadataLine
 */
export function useMetadataWrapped(metadataLine) {
  const metadataWrapped = ref(false)
  /** @type {Element[]} */
  let observedElements = []

  function updateMetadataWrapping() {
    if (!metadataLine.value || !isRendered(metadataLine.value)) return
    const [firstItem, secondItem] = metadataLine.value.children
    metadataWrapped.value = firstItem != null && secondItem != null &&
      Math.abs(firstItem.getBoundingClientRect().top - secondItem.getBoundingClientRect().top) > 1
  }

  onMounted(() => {
    updateMetadataWrapping()
    if (typeof ResizeObserver !== 'function') return
    observedElements = [metadataLine.value, ...metadataLine.value.children]
    for (const element of observedElements) observeChannelResize(element, updateMetadataWrapping)
  })

  onBeforeUnmount(() => {
    for (const element of observedElements) unobserveChannelResize(element, updateMetadataWrapping)
  })

  return metadataWrapped
}
