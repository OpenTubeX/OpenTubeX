// @ts-check
// The settings of the player that are saved as text with several values: the
// look of captions and the speeds of the quick speed bar, like
// CaptionSettings.vue and PlayerSettings.vue.
import { DEFAULT_QUICK_PLAYBACK_SPEED_BAR_OPTIONS } from '../../constants.js'
import { areCaptionSettingsDefault, DEFAULT_CAPTION_SETTINGS, parseCaptionSettings } from '../../renderer/helpers/player/caption-settings.js'
import store from '../../renderer/store/index'
import { saveSetting, settingsScope } from './settingsSave.js'
import { t } from './settingsText.js'

const QUICK_SPEED_LIMIT = 14

const captionSettings = () => parseCaptionSettings(store.getters.getDefaultCaptionSettings)

/** What is being saved for each profile with its own settings, which the next change there builds on. @type {Map<string | null, any>} */
const savingCaptions = new Map()

/** @param {any} settings */
async function saveCaptions(settings) {
  const scope = settingsScope()
  savingCaptions.set(scope, settings)
  try {
    await saveSetting('defaultCaptionSettings', JSON.stringify(settings))
  } finally {
    if (savingCaptions.get(scope) === settings) savingCaptions.delete(scope)
  }
}

/** @typedef {{ id: string, speed: number, name: string }} QuickSpeed */

const newSpeedId = () => `speed-${Date.now()}-${Math.random().toString(36).slice(2)}`

const defaultSpeeds = () => DEFAULT_QUICK_PLAYBACK_SPEED_BAR_OPTIONS.map((option, index) => ({ id: `default-${index}`, ...option }))

/** @param {unknown} speed */
function normalizeSpeed(speed) {
  const parsed = Number.parseFloat(String(speed))
  return Number.isFinite(parsed) && parsed > 0 ? Number.parseFloat(parsed.toFixed(2)) || 1 : 1
}

/** @returns {QuickSpeed[]} */
function quickSpeeds() {
  try {
    const saved = JSON.parse(store.getters.getQuickPlaybackSpeedBarOptions || '[]')
    if (!Array.isArray(saved)) return defaultSpeeds()
    const speeds = saved.map((option, index) => ({
      id: typeof option?.id === 'string' && option.id !== '' ? option.id : `saved-${index}`,
      speed: Number.parseFloat(option?.speed),
      name: typeof option?.name === 'string' ? option.name : '',
    })).filter(({ speed }) => Number.isFinite(speed) && speed > 0)
    return speeds.length > 0 ? speeds : defaultSpeeds()
  } catch {
    return defaultSpeeds()
  }
}

/** @param {number} speed */
function automaticName(speed) {
  if (Math.abs(speed - 1) < 0.01) return t('Video.Player.Normal')
  return speed < 1 ? `${Math.round(speed * 100)}%` : `${speed}x`
}

/** @param {QuickSpeed[]} speeds */
function saveSpeeds(speeds) {
  const normalized = speeds.slice(0, QUICK_SPEED_LIMIT).map(({ id, speed, name }) => ({ id: id || newSpeedId(), speed: normalizeSpeed(speed), name: name.trim() }))
  return saveSetting('quickPlaybackSpeedBarOptions', JSON.stringify(normalized.length > 0 ? normalized : [{ id: newSpeedId(), speed: 1, name: '' }]))
}

export const settingPlaybackSlices = {
  /** Every value of the captions' look, also of settings that older versions saved. */
  'settings.captions': () => {
    const settings = captionSettings()
    return { values: settings, defaults: DEFAULT_CAPTION_SETTINGS, isDefault: areCaptionSettingsDefault(settings) }
  },
  'settings.quickSpeeds': () => {
    const speeds = quickSpeeds()
    return {
      speeds: speeds.map(speed => ({ ...speed, automaticName: automaticName(speed.speed) })),
      canAdd: speeds.length < QUICK_SPEED_LIMIT,
      isDefault: speeds.length === DEFAULT_QUICK_PLAYBACK_SPEED_BAR_OPTIONS.length &&
        speeds.every(({ speed, name }, index) => speed === DEFAULT_QUICK_PLAYBACK_SPEED_BAR_OPTIONS[index].speed && name === DEFAULT_QUICK_PLAYBACK_SPEED_BAR_OPTIONS[index].name),
    }
  },
}

export const settingPlaybackApi = {
  /** @param {{ setting: string, value: any }} input */
  'settings.changeCaption': ({ setting, value }) => saveCaptions({ ...(savingCaptions.get(settingsScope()) ?? captionSettings()), [setting]: value }),
  'settings.resetCaptions': () => saveCaptions({ ...DEFAULT_CAPTION_SETTINGS }),
  /** Adds the speed that follows the last one. */
  'settings.addQuickSpeed': () => {
    const speeds = quickSpeeds()
    if (speeds.length >= QUICK_SPEED_LIMIT) return
    return saveSpeeds([...speeds, { id: newSpeedId(), speed: (speeds.at(-1)?.speed ?? 1) + store.getters.getVideoPlaybackRateInterval, name: '' }])
  },
  /** @param {{ id: string, speed?: string, name?: string }} input */
  'settings.changeQuickSpeed': ({ id, speed, name }) => saveSpeeds(quickSpeeds().map(option => option.id === id
    ? { id, speed: speed === undefined ? option.speed : normalizeSpeed(speed), name: name ?? option.name }
    : option)),
  /** @param {{ id: string }} input */
  'settings.removeQuickSpeed': ({ id }) => saveSpeeds(quickSpeeds().filter(option => option.id !== id)),
  /** @param {{ order: string[] }} input the IDs in their new order */
  'settings.moveQuickSpeed': ({ order }) => saveSpeeds(quickSpeeds().sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))),
  'settings.resetQuickSpeeds': () => saveSpeeds(defaultSpeeds()),
}
