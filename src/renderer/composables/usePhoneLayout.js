import { effectScope, onBeforeUnmount, ref, watch } from 'vue'

import { softwareKeyboardOpen } from '../helpers/phoneViewport'

/** The width or height up to which windows use the phone layout */
export const PHONE_LAYOUT_MAX_SIZE = 600
// Use compact controls when either dimension leaves little room for popups.
export const PHONE_LAYOUT_QUERY = `(max-width: ${PHONE_LAYOUT_MAX_SIZE}px), (max-height: ${PHONE_LAYOUT_MAX_SIZE}px)`

/**
 * Every list card and icon button asks for the same few queries, so each query
 * string shares one MediaQueryList, one ref and one change listener.
 * @type {Map<string, { query: MediaQueryList, matches: import('vue').Ref<boolean>, update: () => void, consumers: number }>}
 */
const sharedQueries = new Map()

/**
 * @param {string} mediaQuery
 * @returns {import('vue').Ref<boolean>}
 */
export function usePhoneLayout(mediaQuery = PHONE_LAYOUT_QUERY) {
  let shared = sharedQueries.get(mediaQuery)

  if (!shared) {
    const query = window.matchMedia(mediaQuery)
    const matches = ref(query.matches)
    // Android shortens the page for its keyboard, which can leave a tablet as
    // little height as a phone has. Switching the layout then would move or hide
    // the focused field, which closes the keyboard again.
    const ignoresKeyboard = mediaQuery === PHONE_LAYOUT_QUERY
    const update = () => {
      if (!ignoresKeyboard || !softwareKeyboardOpen.value) matches.value = query.matches
    }
    shared = { query, matches, update, consumers: 0 }
    sharedQueries.set(mediaQuery, shared)
    // Detached, as the query outlives the component that asks for it first
    if (ignoresKeyboard) effectScope(true).run(() => watch(softwareKeyboardOpen, update, { flush: 'sync' }))
  }

  if (shared.consumers++ === 0) {
    // Nothing listened while no consumer was mounted, so refresh a stale value.
    shared.update()
    shared.query.addEventListener('change', shared.update)
  }

  onBeforeUnmount(() => {
    if (--shared.consumers === 0) {
      shared.query.removeEventListener('change', shared.update)
    }
  })

  return shared.matches
}
