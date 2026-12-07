// @ts-check

/**
 * The platforms besides YouTube that the user doesn't use, by ID, from the
 * saved `disabledPlatforms` setting.
 * @param {unknown} value
 * @returns {string[]}
 */
export function normalizeDisabledPlatforms(value) {
  return Array.isArray(value) ? value.filter(id => typeof id === 'string') : []
}

/**
 * The Twitch page shows while it's turned on and Twitch is used.
 * @param {unknown} enableTwitchPage
 * @param {unknown} disabledPlatforms
 */
export function isTwitchPageEnabled(enableTwitchPage, disabledPlatforms) {
  return enableTwitchPage !== false && !normalizeDisabledPlatforms(disabledPlatforms).includes('twitch')
}
