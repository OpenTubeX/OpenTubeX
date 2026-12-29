/**
 * Whether the device has a touch screen, the same check Shaka uses to turn
 * on its touch gestures.
 */
export function hasTouchScreen() {
  return globalThis.navigator?.maxTouchPoints > 0
}

/** Whether the main input is a finger rather than a mouse. */
export function hasCoarsePointer() {
  return globalThis.matchMedia?.('(pointer: coarse)').matches === true
}
