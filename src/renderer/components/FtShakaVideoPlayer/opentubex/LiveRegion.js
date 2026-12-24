/**
 * Renders its default slot in its own render, so state that only the slot
 * reads, like stats that update with playback or a value that changes on
 * every step of a drag, renders this part again instead of the whole player
 * template. The slot keeps the player's scoped styles and template refs, and
 * adds no element of its own.
 *
 * A slot that uses variables of an enclosing `v-for` or slot scope renders
 * again with the parent as well, so place it outside of them.
 */
export default {
  name: 'LiveRegion',
  setup: (_, { slots }) => () => slots.default?.()
}
