/** Pixels that one press of a Vim-style scroll key moves, Vimium's default */
export const DEFAULT_VIM_SCROLL_STEP = 60
export const MIN_VIM_SCROLL_STEP = 20
export const MAX_VIM_SCROLL_STEP = 600
export const VIM_SCROLL_STEP_INCREMENT = 10

/**
 * @param {unknown} value
 * @returns {number}
 */
export function normalizeVimScrollStep(value) {
  const step = Number(value)

  return Number.isFinite(step) && step > 0
    ? Math.max(MIN_VIM_SCROLL_STEP, Math.min(MAX_VIM_SCROLL_STEP, step))
    : DEFAULT_VIM_SCROLL_STEP
}
