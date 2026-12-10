import { ref } from 'vue'

/**
 * The grayscale filter the page currently paints with: '' when none applies,
 * otherwise the grayscale scope. Page captures show the page with this filter,
 * so a capture only matches the page while the filter is unchanged.
 */
export const tabPreviewFilter = ref('')

/** @param {string} filter */
export function setTabPreviewFilter(filter) {
  tabPreviewFilter.value = filter
  // The main process outlives a renderer reload, so report the first value too.
  if (process.env.IS_ELECTRON) window.ftElectron?.tabs?.setPreviewFilter?.(filter)
}
