// @ts-check
// Choices that change several settings at once: Data saver, the buffer and the
// focus level, like FtSettingPresetRow.vue and the components that use it.
import { BUFFER_PRESETS } from '../../renderer/helpers/player/buffering.js'
import { getAutoQualityFallback, playbackEngineSupportsAutoQuality } from '../../renderer/helpers/player/autoQuality.js'
import {
  findSettingPreset, getDataSaverPresets, getDataSaving, getFocusPresets, getSettingPresetChanges, queueSettingPresetApply,
} from '../../renderer/helpers/settingPresets.js'
import { SYNC_SETTING_LABELS, SYNC_SETTING_VALUE_LABELS } from '../../renderer/helpers/sync-setting-labels.js'
import store from '../../renderer/store/index'
import { DEFAULT_SETTINGS, defaultGetterId, defaultUpdaterId } from '../../renderer/store/modules/settings'
import { locate } from './settingsSearch.js'
import { t } from './settingsText.js'

/** @type {any} */
const getters = store.getters

/** @param {string} key */
const read = key => getters[defaultGetterId(key)]

/** The quality in use. Where auto quality is unavailable, a stored `auto` plays a fixed one. */
export function currentDefaultQuality() {
  const value = getters.getDefaultQuality
  return value === 'auto' && !supportsAutoQuality() ? getAutoQualityFallback() : value
}

export const supportsAutoQuality = () => playbackEngineSupportsAutoQuality(getters.getVideoPlaybackEngine, getters.getBuiltInStreams)

// --- Data saver

const DATA_SAVER_OPTIONS = { supportsMeteredNetworks: true }
const DATA_SAVER_PRESETS = getDataSaverPresets(DEFAULT_SETTINGS, DATA_SAVER_OPTIONS)

/**
 * @param {string} key
 * @param {any} value
 */
function dataSaving(key, value) {
  return getDataSaving(key, key === 'defaultQuality' && value === 'auto' ? currentDefaultQuality() : value, DATA_SAVER_OPTIONS)
}

/** The settings that Data saver changes, where they are, and whether they save data right now. */
function dataSaverSettings() {
  return Object.keys(DATA_SAVER_PRESETS.off).map(key => {
    const value = key === 'defaultQuality' ? currentDefaultQuality() : read(key)
    return {
      place: locate({ setting: key }),
      // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -- the keys of sync-setting-labels.js
      label: t(/** @type {any} */ (SYNC_SETTING_LABELS)[key]),
      // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -- the keys of sync-setting-labels.js
      value: key === 'bufferAhead' ? `${value}s` : t(/** @type {any} */ (SYNC_SETTING_VALUE_LABELS)[key][value]),
      savesData: dataSaving(key, value) !== 'off',
    }
  })
}

// --- Presets by row

/**
 * @typedef {object} PresetRow
 * @property {import('../../renderer/helpers/settingPresets.js').SettingPresets} presets
 * @property {import('../../renderer/helpers/settingPresets.js').MatchesPresetValue} matches
 * @property {() => string[]} [ignoredKeys] settings that a choice also sets, but that don't make it custom when changed
 */

/** @param {string} _key @param {unknown} current @param {unknown} presetValue */
const isSame = (_key, current, presetValue) => current === presetValue

/** @type {Record<string, PresetRow>} */
const PRESET_ROWS = {
  dataSaver: {
    presets: DATA_SAVER_PRESETS,
    matches: (key, current, presetValue) => dataSaving(key, current) === dataSaving(key, presetValue),
  },
  bufferPreset: { presets: BUFFER_PRESETS, matches: isSame },
  focusLevel: {
    presets: getFocusPresets(DEFAULT_SETTINGS),
    matches: isSame,
    // The focus settings don't show these, see DistractionSettings.vue.
    ignoredKeys: () => getters.getHideRecommendedVideos ? ['playNextVideo', 'hideEndScreenRecommendations'] : ['playNextVideo'],
  },
}

/** @param {PresetRow} row */
function currentPreset({ presets, matches, ignoredKeys }) {
  const ignored = ignoredKeys?.() ?? []
  return findSettingPreset(presets, read, (key, current, presetValue) => ignored.includes(key) || matches(key, current, presetValue))
}

/** Which profile's settings an edit changes. */
const settingsScope = () => getters.getProfileSettingsTarget

export const settingPresetSlices = {
  /** The preset that the current values match, by row. */
  'settings.presets': () => Object.fromEntries(Object.entries(PRESET_ROWS).map(([id, row]) => [id, currentPreset(row)])),
  'settings.dataSaver': dataSaverSettings,
}

export const settingPresetsApi = {
  /** @param {{ row: string, preset: string }} input */
  'settings.applyPreset': async ({ row, preset }) => {
    let saved = true
    // The queue catches errors, as the next choice still runs.
    await queueSettingPresetApply(async () => {
      const { presets, matches } = PRESET_ROWS[row]
      const results = await Promise.all(getSettingPresetChanges(presets[preset], read, matches).map(([key, value]) => store.dispatch(defaultUpdaterId(key), value)))
      saved = !results.includes(false)
    }, settingsScope)
    if (!saved) throw new Error(`${row} could not be saved`)
  },
}
