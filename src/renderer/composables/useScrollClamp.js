import { nextTick, onScopeDispose, toValue, watch } from 'vue'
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
  const runClamp = () => {
    const scrollerElement = toValue(scroller)
    const contentElement = toValue(content)
    if (scrollerElement && contentElement && toValue(enabled)) clampOverlayScrollTop(scrollerElement, contentElement)
  }
  const clamp = () => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(runClamp)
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
      // ResizeObserver runs after layout and before paint, so clamping here
      // avoids forcing a synchronous layout in the next animation frame.
      cancelAnimationFrame(frame)
      runClamp()
    })
    observer.observe(scrollerElement)
    observer.observe(contentElement)
  }, { flush: 'post' })
  // A scope, unlike an unmount hook, also ends with an effect scope that a
  // component starts later, such as for a dropdown's first opening.
  onScopeDispose(() => {
    observer?.disconnect()
    cancelAnimationFrame(frame)
  })
  return clamp
}
