import { onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { isRendered } from '../helpers/rendered'
import store from '../store'

/**
 * Keeps the header of a dock or phone sheet in one row. Until its title fits
 * beside the actions, the header's `data-overflow` level rises: 1 hides the
 * title icon, and the panel's styles hide or move an action per further level.
 * Only then does the title truncate.
 * @param {import('vue').Ref<HTMLElement | null>} header its `h3` starts with the icon
 * @param {import('vue').Ref<HTMLElement | null>} label the title's text, which truncates
 * @param {{
 *   enabled: () => boolean,
 *   maxLevel: () => number,
 *   contents: import('vue').WatchSource[]
 * }} options `contents` are what adds, removes, or resizes parts of the header
 * @returns {import('vue').Ref<number>} the level
 */
export function useFittedHeader(header, label, { enabled, maxLevel, contents }) {
  const { locale } = useI18n()
  const level = ref(0)

  function fit() {
    if (!header.value || !label.value) return
    const { dataset } = header.value
    if (!enabled()) {
      delete dataset.overflow
      level.value = 0
      return
    }
    if (!isRendered(header.value)) return

    // Compare unrounded widths, as a fractional overflow already shows an
    // ellipsis. The tolerance only absorbs float noise from zoom and transforms;
    // a real overflow is at least one layout unit (1/64 device pixel).
    const text = document.createRange()
    text.selectNodeContents(label.value)
    let fitted = 0
    for (let previousWidth = -1; ; fitted++) {
      dataset.overflow = String(fitted)
      const width = label.value.getBoundingClientRect().width
      if (text.getBoundingClientRect().width - width < 0.001) break
      if (fitted === maxLevel()) {
        // The last level can hide a part that takes no room from the title,
        // such as the queue's count below it in portrait sheets.
        if (width - previousWidth < 0.001) fitted--
        break
      }
      previousWidth = width
    }
    dataset.overflow = String(fitted)
    level.value = fitted
  }

  // Fitting never resizes the header. Its icon is observed too, as icon packs can render it later.
  const resizeObserver = new ResizeObserver(fit)
  watch([header, enabled], ([element, fits]) => {
    resizeObserver.disconnect()
    if (!element || !fits) return
    resizeObserver.observe(element)
    resizeObserver.observe(element.querySelector('h3').firstElementChild)
  }, { flush: 'post' })
  watch([enabled, locale, () => store.getters.getAppFont, ...contents], fit, { flush: 'post' })
  // A web font that finishes loading changes the title width, not the header's.
  document.fonts.addEventListener('loadingdone', fit)
  onBeforeUnmount(() => {
    resizeObserver.disconnect()
    document.fonts.removeEventListener('loadingdone', fit)
  })

  return level
}
