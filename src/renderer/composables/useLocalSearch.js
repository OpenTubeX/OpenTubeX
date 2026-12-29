import { onBeforeUnmount, onMounted } from 'vue'
import { useTabContext } from '../tabs/TabContext'

export const LOCAL_SEARCH_EVENT = 'opentubex:focus-local-search'

/**
 * Let the current page or prompt handle Find before the general find bar opens.
 * The target can be the button that reveals a collapsed search field.
 * @param {import('vue').Ref<{$el: HTMLElement, focus?: () => void} | null>} target
 * @param {() => void} [open]
 */
export function useLocalSearch(target, open) {
  const { isTabPresented } = useTabContext()

  function handleFind(event) {
    if (event.defaultPrevented || isTabPresented?.value === false) return
    const control = target.value
    if (!control || control.$el.closest('[inert], :disabled') || control.$el.querySelector('input:disabled')) return

    event.preventDefault()
    if (open) open()
    else control.focus()
  }

  onMounted(() => window.addEventListener(LOCAL_SEARCH_EVENT, handleFind))
  onBeforeUnmount(() => window.removeEventListener(LOCAL_SEARCH_EVENT, handleFind))
}
