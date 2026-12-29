import { onBeforeUnmount, onMounted, ref } from 'vue'

/** @type {Map<Element, import('vue').Ref<boolean>>} */
const tracked = new Map()
/** @type {IntersectionObserver | null} */
let observer = null

/**
 * Not created in the composable, where the shared observer would keep the
 * first component's element from being collected.
 * @param {IntersectionObserverEntry[]} entries
 */
function handleEntries(entries) {
  for (const { target, isIntersecting } of entries) {
    const state = tracked.get(target)
    if (state !== undefined) state.value = isIntersecting
  }
}

/**
 * Whether the element shows in the window, from one observer that all share.
 *
 * Running CSS animations keep the WebView drawing every frame, also once their
 * element scrolled away or its page is kept hidden for Back. Content-visibility
 * then skips the styles that would pause them, so components take their
 * animated parts out while this is false.
 * @param {import('vue').Readonly<import('vue').ShallowRef<Element | null>>} elementRef
 * @returns {import('vue').Ref<boolean>}
 */
export function useOnScreen(elementRef) {
  const onScreen = ref(true)
  /** @type {Element | null} */
  let element = null
  onMounted(() => {
    element = elementRef.value
    if (element === null) return
    observer ??= new IntersectionObserver(handleEntries)
    tracked.set(element, onScreen)
    observer.observe(element)
  })
  onBeforeUnmount(() => {
    if (element === null) return
    tracked.delete(element)
    observer?.unobserve(element)
  })
  return onScreen
}
