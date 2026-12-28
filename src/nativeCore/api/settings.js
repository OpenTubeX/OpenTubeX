// @ts-check
import { shallowRef, watch } from 'vue'
import { parseCaptionSettings } from '../../renderer/helpers/player/caption-settings.js'
import { parseQuickPlaybackSpeedOptions } from '../../renderer/helpers/player/quickPlaybackRateLabel.js'
import i18n from '../../renderer/i18n/index'
import store from '../../renderer/store/index'
import {
  DEFAULT_SETTINGS,
  defaultGetterId,
  defaultUpdaterId,
} from '../../renderer/store/modules/settings'
import { SCOPED_SEEN_MARK_SETTINGS } from '../../subscriptionSeenMarkSettings.js'
import { settingTraits } from '../../settingTraits.js'
import { defineSlices } from '../slices.js'
import { emit } from '../transport.js'
import { SETTING_METHODS, SETTING_SLICES } from './settingsNames.js'

/** Never leave the core. The interface only needs to know whether they are set. */
const SECRET_SETTINGS = new Set([
  ...Object.keys(DEFAULT_SETTINGS).filter(id => settingTraits(id).secret === true),
  'settingsPassword',
  'syncServerPrivacySalt',
  'syncServerTokenRotation',
  'syncServerExpiredSession',
])

/** Bookkeeping of the shared code, which can hold several megabytes and shows nowhere. */
const INTERNAL_SETTINGS = new Set([
  ...SCOPED_SEEN_MARK_SETTINGS,
  'profileSettingsState',
  'syncServerSettingUpdatedAt',
  'syncServerSnapshot',
  'youTubeAccountSyncState',
  'twitchAccountSyncState',
  'odyseeAccountSyncState',
])

/**
 * Settings with JSON that each reader parses, as older versions saved other forms.
 * @type {Record<string, (value: any) => unknown>}
 */
const PARSED_SETTINGS = {
  defaultCaptionSettings: parseCaptionSettings,
  quickPlaybackSpeedBarOptions: parseQuickPlaybackSpeedOptions,
}

/**
 * @param {string} id
 * @param {any} value
 */
function visibleValue(id, value) {
  if (Object.hasOwn(PARSED_SETTINGS, id)) return JSON.stringify(PARSED_SETTINGS[id](value))
  return SECRET_SETTINGS.has(id) ? value !== '' && value !== null && value !== undefined && value !== false : value
}

const visibleSettings = () => Object.keys(store.state.settings).filter(id => !INTERNAL_SETTINGS.has(id))

/**
 * What the getter makes of the saved value, as in the WebView interface. A backup, a profile or an older version
 * can bring a value that only makes sense after it.
 * @param {string} id
 */
const currentValue = id => visibleValue(id, store.getters[defaultGetterId(id)])

export function snapshot() {
  return Object.fromEntries(visibleSettings().map(id => [id, currentValue(id)]))
}

/** Tells the app about every changed setting, together with those that changed with it. */
export function watchSettings() {
  // A new language only applies once its messages have loaded, some time after its setting changed.
  watch(i18n.global.locale, locale => emit('localeChanged', locale), { flush: 'sync' })
  /** @type {Record<string, unknown>} */
  let changed = {}
  let scheduled = false
  for (const id of visibleSettings()) {
    store.watch(() => currentValue(id), value => {
      changed[id] = value ?? null
      if (scheduled) return
      scheduled = true
      queueMicrotask(() => {
        scheduled = false
        emit('settingsChanged', changed)
        changed = {}
      })
    })
  }
}

/** What only the settings pages need, which is not part of the start of the app. */
const pages = shallowRef(/** @type {typeof import('./settingsPages.js') | null} */ (null))
/** @type {Promise<typeof import('./settingsPages.js')> | null} */
let loading = null

function loadPages() {
  loading ??= import('./settingsPages.js').then(loaded => {
    pages.value = loaded
    return loaded
  }, error => {
    // The next use tries again.
    loading = null
    throw error
  })
  return loading
}

defineSlices(Object.fromEntries(SETTING_SLICES.map(name => [name, (/** @type {any} */ input) => {
  if (pages.value) return pages.value.slices[name](input)
  loadPages().catch(error => console.error('Could not load the settings pages', error))
  return null
}])))

export const settingsApi = {
  /** The defaults, which the interface compares with to mark changed settings. */
  'settings.defaults': () => Object.fromEntries(Object.entries(DEFAULT_SETTINGS)
    .filter(([id]) => !INTERNAL_SETTINGS.has(id)).map(([id, value]) => [id, visibleValue(id, value)])),
  /** @param {{ id: string, value: any }} input */
  'settings.update': async ({ id, value }) => {
    if (!Object.hasOwn(store.state.settings, id)) throw new Error(`Unknown setting ${id}`)
    // Updaters resolve to false when the value could not be saved, which the store then keeps out.
    if (await store.dispatch(defaultUpdaterId(id), value) === false) throw new Error(`${id} could not be saved`)
  },
  ...Object.fromEntries(SETTING_METHODS.map(name => (
    [name, async (/** @type {any} */ input, /** @type {any} */ context) => (await loadPages()).api[name](input, context)]
  ))),
}
