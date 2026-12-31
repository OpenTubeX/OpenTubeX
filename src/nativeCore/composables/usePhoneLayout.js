// @ts-check
// Takes the place of the WebView interface's query for phone windows in the
// native core, whose own page has no size. The pages that the core runs get the
// layout of the app's window instead.
import { computed, inject } from 'vue'

export const PHONE_LAYOUT_MAX_SIZE = 600
export const PHONE_LAYOUT_QUERY = `(max-width: ${PHONE_LAYOUT_MAX_SIZE}px), (max-height: ${PHONE_LAYOUT_MAX_SIZE}px)`

/** Provided to each page that runs. @type {import('vue').InjectionKey<{ phone: boolean, columns: number }>} */
export const pageLayoutKey = Symbol('native-page-layout')

/** @returns {import('vue').ComputedRef<boolean>} */
export function usePhoneLayout() {
  const layout = inject(pageLayoutKey, null)
  return computed(() => layout?.phone ?? true)
}
