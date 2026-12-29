import store from '../store/index'
import { focusAdjacentTile, focusFirstVisibleVideo } from './tileNavigation'

/**
 * Moves focus between tiles with the arrow keys once a tile has focus.
 * @param {KeyboardEvent} event
 */
export function moveTileFocus(event) {
  // The TV layout moves by what lies in the direction, so left reaches its rail instead of the previous row.
  if (store.getters.getTvLayout || !focusAdjacentTile(event)) return
  event.preventDefault()
  store.dispatch('showOutlines')
}

/** Focuses the first video in view, from where the arrow keys move on. */
export function focusFirstVideo() {
  if (focusFirstVisibleVideo()) store.dispatch('showOutlines')
}
