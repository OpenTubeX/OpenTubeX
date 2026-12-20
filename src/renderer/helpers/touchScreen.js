/**
 * Whether the device has a touch screen, the same check Shaka uses to turn
 * on its touch gestures.
 */
export function hasTouchScreen() {
  return globalThis.navigator?.maxTouchPoints > 0
}
