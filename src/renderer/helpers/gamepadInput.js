import { ref } from 'vue'

import store from '../store/index'

// Shared with hints without loading gamepad navigation before it is needed.
export const gamepadInputLast = ref(false)

/**
 * Whether the arrow keys come from a TV remote or gamepad, which have no Tab
 * key to leave a group with that the arrow keys move in.
 */
export function movesWithoutTab() {
  return store.getters.getTelevision || gamepadInputLast.value
}
