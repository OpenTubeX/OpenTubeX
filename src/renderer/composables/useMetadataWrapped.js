import { onBeforeUnmount, onMounted, ref } from 'vue'

import { isRendered } from '../helpers/rendered'
import { observeResize, unobserveResize } from '../helpers/sharedResizeObserver'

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
    observedElements = [metadataLine.value, ...metadataLine.value.children]
    for (const element of observedElements) observeResize(element, updateMetadataWrapping)
  })

  onBeforeUnmount(() => {
    for (const element of observedElements) unobserveResize(element)
  })

  return metadataWrapped
}
