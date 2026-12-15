import { nextTick, onBeforeUnmount, toValue, watch } from 'vue'
import { clampOverlayScrollTop } from '../helpers/overlayScrollbars'

/**
 * Clamp a themed scroller to its rendered content end after the scroller or
 * its content resizes. Observe a stable content wrapper rather than rows that
 * come and go.
 *
 * @param {import('vue').MaybeRefOrGetter<HTMLElement | null | undefined>} scroller
 * @param {import('vue').MaybeRefOrGetter<HTMLElement | null | undefined>} content
 * @param {object} [options]
 * @param {import('vue').MaybeRefOrGetter<boolean>} [options.enabled] Skips clamping while false, such as
 *   in a layout where the element does not scroll
 * @param {() => void} [options.onResize] Runs whenever either element resizes,
 *   before the clamp
 * @returns {() => void} schedules a clamp for the next frame, for changes the
 *   observer cannot see
 */
export function useScrollClamp(scroller, content, { enabled = true, onResize } = {}) {
  let observer
  let frame
  const clamp = () => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      const scrollerElement = toValue(scroller)
      const contentElement = toValue(content)
      if (scrollerElement && contentElement && toValue(enabled)) clampOverlayScrollTop(scrollerElement, contentElement)
    })
  }
  watch([() => toValue(scroller), () => toValue(content)], async ([scrollerElement, contentElement], _oldValue, onCleanup) => {
    let cancelled = false
    onCleanup(() => {
      cancelled = true
      observer?.disconnect()
    })
    observer?.disconnect()
    await nextTick()
    if (cancelled || !scrollerElement || !contentElement) return
    observer = new ResizeObserver(() => {
      onResize?.()
      clamp()
    })
    observer.observe(scrollerElement)
    observer.observe(contentElement)
    clamp()
  }, { flush: 'post' })
  onBeforeUnmount(() => {
    observer?.disconnect()
    cancelAnimationFrame(frame)
  })
  return clamp
}
