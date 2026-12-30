import { BUFFER_PRESETS } from './player/buffering.js'

/** Video quality the data saver plays at most */
export const DATA_SAVER_QUALITY = '480'

/**
 * Settings that a choice such as Data saver sets together, by preset name.
 * @typedef {Record<string, Record<string, unknown>>} SettingPresets
 */

/**
 * Data saver levels: Off undoes what saves data, On metered networks only
 * limits what can follow the network type, and Always also plays lower
 * qualities, buffers less and loads no thumbnail previews.
 * @param {Record<string, unknown>} defaults
 * @param {{ supportsMeteredNetworks: boolean }} options
 * @returns {SettingPresets}
 */
export function getDataSaverPresets(defaults, { supportsMeteredNetworks }) {
  const off = {
    defaultQuality: defaults.defaultQuality,
    ...(supportsMeteredNetworks ? { meteredNetworkQualityLimit: 'none' } : {}),
    thumbnailDataSaverMode: 'off',
    thumbnailPreviewMode: defaults.thumbnailPreviewMode,
    bufferAhead: BUFFER_PRESETS.default.bufferAhead
  }
  return {
    off,
    ...(supportsMeteredNetworks
      ? {
          metered: {
            ...off,
            meteredNetworkQualityLimit: DATA_SAVER_QUALITY,
            thumbnailDataSaverMode: 'metered'
          }
        }
      : {}),
    // Leaves the limit on metered networks alone, as every network is limited
    always: {
      defaultQuality: DATA_SAVER_QUALITY,
      thumbnailDataSaverMode: 'always',
      thumbnailPreviewMode: 'off',
      bufferAhead: BUFFER_PRESETS.dataSaver.bufferAhead
    }
  }
}

/**
 * When a value of one of the data saver's settings saves data. Values that
 * save as much as a level's own, such as 4K and 1080p, belong to the same
 * level, so choosing one keeps them. `some` saves less than any level does.
 * @param {string} key
 * @param {unknown} value
 * @param {{ supportsMeteredNetworks: boolean }} options
 * @returns {'off' | 'some' | 'metered' | 'always'}
 */
export function getDataSaving(key, value, { supportsMeteredNetworks }) {
  switch (key) {
    case 'defaultQuality':
      return Number(value) <= Number(DATA_SAVER_QUALITY) ? 'always' : 'off'
    case 'meteredNetworkQualityLimit':
      if (value === 'none') return 'off'
      return Number(value) <= Number(DATA_SAVER_QUALITY) ? 'metered' : 'some'
    case 'thumbnailDataSaverMode':
      // Synced from a device that knows metered networks, it does nothing on one that doesn't.
      return value === 'metered' && !supportsMeteredNetworks ? 'off' : value
    case 'thumbnailPreviewMode':
      return value === 'off' ? 'always' : 'off'
    case 'bufferAhead':
      return value <= BUFFER_PRESETS.dataSaver.bufferAhead ? 'always' : 'off'
  }
}

const LIGHT_FOCUS_KEYS = [
  'hideRecommendedVideos',
  'hideEndScreenRecommendations',
  'hideRecommendationDetails',
  'hideEndScreenAnnotations',
  'hidePopularityGraph',
  'hideChannelShorts'
]

const STRICT_FOCUS_KEYS = [
  ...LIGHT_FOCUS_KEYS,
  'hideComments',
  'hideLiveChat',
  'hideLiveChatReplay',
  'hideVideoLikesAndDislikes',
  'hideVideoViews',
  'hideChannelSubscriptions',
  'hideSubscriptionsShorts',
  'hideSearchShorts',
  'hideStartupSplash'
]

/**
 * Distraction-free levels: Light hides recommendations, and Strict also
 * hides comments, chat, counts and Shorts. Off shows them all again. Like
 * hiding recommendations by hand, Light and Strict stop playing them next.
 * @param {Record<string, unknown>} defaults
 * @returns {SettingPresets}
 */
export function getFocusPresets(defaults) {
  const level = hiddenKeys => Object.fromEntries(STRICT_FOCUS_KEYS.map(key => [
    key,
    hiddenKeys.includes(key) ? true : defaults[key]
  ]))
  return {
    off: level([]),
    light: { ...level(LIGHT_FOCUS_KEYS), playNextVideo: false },
    strict: { ...level(STRICT_FOCUS_KEYS), playNextVideo: false }
  }
}

/**
 * Whether a setting's current value counts as the one a preset sets.
 * @callback MatchesPresetValue
 * @param {string} key
 * @param {unknown} current
 * @param {unknown} presetValue
 * @returns {boolean}
 */

/**
 * The preset whose settings all match their current values, or `custom`.
 * @param {SettingPresets} presets
 * @param {(key: string) => unknown} read
 * @param {MatchesPresetValue} matches
 * @returns {string}
 */
export function findSettingPreset(presets, read, matches) {
  const match = Object.entries(presets).find(([, values]) => (
    Object.entries(values).every(([key, value]) => matches(key, read(key), value))
  ))
  return match?.[0] ?? 'custom'
}

let pendingPresetApply = Promise.resolve()

/**
 * Runs preset choices one after another across every row, even ones that
 * were closed and opened again, so each choice compares against the values
 * the previous one saved. A choice still queued when the settings scope,
 * such as the active profile, changes is dropped, as it would edit the new one.
 * @param {() => Promise<void>} apply
 * @param {() => unknown} readScope
 * @returns {Promise<void>}
 */
export function queueSettingPresetApply(apply, readScope) {
  const scope = readScope()
  pendingPresetApply = pendingPresetApply
    .then(() => readScope() === scope ? apply() : undefined)
    .catch(error => console.error(error))
  return pendingPresetApply
}

/**
 * The settings a preset changes, which leaves out those whose current values match it.
 * @param {Record<string, unknown>} preset
 * @param {(key: string) => unknown} read
 * @param {MatchesPresetValue} matches
 * @returns {[string, unknown][]}
 */
export function getSettingPresetChanges(preset, read, matches) {
  return Object.entries(preset).filter(([key, value]) => !matches(key, read(key), value))
}
