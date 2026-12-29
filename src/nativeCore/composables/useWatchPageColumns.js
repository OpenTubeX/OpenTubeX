// @ts-check
// Takes the place of the WebView interface's measurements of the watch page in
// the native core, which draws no page. The app counts the columns instead.
import { computed, inject, ref } from 'vue'
import { pageLayoutKey } from './usePhoneLayout.js'

const screenColumns = ref(0)

/** @returns {import('vue').ComputedRef<number>} how many columns of panels fit beside the video of the page that runs */
export function useFittingColumns() {
  const layout = inject(pageLayoutKey, null)
  return computed(() => layout?.columns ?? 0)
}

/** How many columns fit while the app fills the screen in landscape. */
export const useScreenColumns = () => screenColumns

/** @param {number} columns */
export function setScreenColumns(columns) { screenColumns.value = columns }
