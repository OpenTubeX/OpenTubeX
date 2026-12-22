// Playback speed sliders move in fine steps regardless of the interval
// setting, which sets the step of the - and + buttons, the keyboard shortcuts,
// and swipes. The minimum is a floor that can lie between an interval's steps.
export const PLAYBACK_RATE_SLIDER_MIN = 0.1
export const PLAYBACK_RATE_SLIDER_STEP = 0.05

// Few enough to fit on one row of the menu.
const PLAYBACK_RATE_PRESETS = [0.5, 1, 1.25, 1.5, 1.75, 2, 3]

/**
 * The playback speed menu's presets: common speeds up to the maximum rate.
 * The slider reaches every other speed, so the list stays short.
 * @param {number} maximum
 * @returns {number[]}
 */
export function getPlaybackRatePresets(maximum) {
  return PLAYBACK_RATE_PRESETS.filter(rate => rate <= maximum)
}
