// @ts-check
// The settings of the quick settings panel with their choices, following
// FtQuickSettingsMenuPanel.vue and FtQuickSettingControl.vue.
import { ref } from 'vue'
import { BUILTIN_BASE_THEME_TRANSLATION_KEYS, BUILTIN_BASE_THEME_VALUES } from '../../constants'
import { getThemeClassification, hasFixedThemeColors } from '../../appearanceSettings'
import { customThemeValue, isCustomThemeValue } from '../../customTheme'
import { getPageListTypeSetting, LIST_TYPE_PAGES, VIEW_TYPE_VALUES } from '../../pageListTypes'
import { MAX_THUMBNAIL_SIZE, MIN_THUMBNAIL_SIZE, PHONE_THUMBNAIL_MAX_SIZE, THUMBNAIL_SIZE_STEP } from '../../renderer/constants/thumbnailSize'
import { CAPACITOR_UI_SCALE_MAX, CAPACITOR_UI_SCALE_MIN } from '../../renderer/helpers/capacitorUiScale'
import { RESOLUTION_VALUES } from '../../renderer/composables/useQualityOptions'
import { colors } from '../../renderer/helpers/colors'
import { getAutoQualityFallback, playbackEngineSupportsAutoQuality } from '../../renderer/helpers/player/autoQuality'
import { PLAYBACK_RATE_SLIDER_MIN, PLAYBACK_RATE_SLIDER_STEP } from '../../renderer/helpers/player/playbackRates'
import { createQuickSettingCatalog, createQuickSettingSections, isQuickSettingPaired } from '../../renderer/helpers/quickSettings'
import { getOptionIcons } from '../../renderer/helpers/settingOptionIcons'
import { getSettingPerformanceImpact } from '../../renderer/helpers/settingsPerformanceImpact'
import i18n, { localeTranslationPercentages, tmWithFallback } from '../../renderer/i18n/index'
import {
  DEFAULT_SETTINGS, isSettingSyncable, isSettingSyncEnabled, settingSyncOption,
} from '../../renderer/store/modules/settings'
import store from '../../renderer/store/index'
import allLocales from '../../../static/locales/activeLocales.json'
import { saveSetting } from '../api/settingsSave.js'
import { setScreenColumns } from '../composables/useWatchPageColumns.js'
import { iconName } from './app.js'
import { availableNavigationItems } from './navigation.js'

/** @type {any} */
const t = i18n.global.t
const VIEW_TYPE_ICONS = ['border-all', 'grip-lines', 'list']
const systemDark = ref(false)

/** @typedef {{ value: any, name: string, icon?: string | null, color?: string, group?: string }} Option */

/** @param {any} settings */
function shownTheme(settings) {
  if (settings.baseTheme !== 'system') return settings.baseTheme
  return systemDark.value ? settings.systemDarkTheme : settings.systemLightTheme
}

/** @returns {Option[]} */
function themeOptions() {
  const names = /** @type {any} */ (tmWithFallback('Settings.Theme Settings.Base Theme'))
  const customThemes = store.getters.getCustomThemes
  const groupName = (/** @type {string} */ value) => customThemes.length === 0 || value === 'system'
    ? undefined
    : isCustomThemeValue(value) ? t('Settings.Theme Settings.Base Theme.Custom Themes') : t('Settings.Theme Settings.Base Theme.Built-in Themes')
  return [
    ...BUILTIN_BASE_THEME_VALUES.map((/** @type {string} */ value, /** @type {number} */ index) => {
      const key = BUILTIN_BASE_THEME_TRANSLATION_KEYS[index]
      return { value, name: names[key] ?? key }
    }),
    ...customThemes.map((/** @type {any} */ { id, name }) => ({ value: customThemeValue(id), name })),
  ].map(option => ({ ...option, group: groupName(option.value) }))
}

/** @param {'light' | 'dark'} classification */
function systemThemeOptions(classification) {
  return themeOptions().filter(({ value }) => getThemeClassification(value, store.getters.getCustomThemes) === classification)
}

/** @returns {Option[]} */
function colorOptions() {
  const names = /** @type {any} */ (tmWithFallback('Settings.Theme Settings.Main Color Theme'))
  return colors.map((/** @type {any} */ { name, value }) => {
    const key = name.replaceAll(/([a-z])([A-Z])/g, '$1 $2')
    return { value: name, name: names[key] ?? key, color: value }
  })
}

/** @returns {Option[]} */
function viewTypeOptions() {
  const names = [
    t('Settings.General Settings.Video View Type.Grid'),
    t('Settings.General Settings.Video View Type.Full Width'),
    t('Settings.General Settings.Video View Type.List'),
  ]
  return VIEW_TYPE_VALUES.map((value, index) => ({ value, name: names[index], icon: VIEW_TYPE_ICONS[index] }))
}

/** @returns {Option[]} */
function qualityOptions() {
  const names = [
    t('Settings.Player Settings.Default Quality.4k'),
    t('Settings.Player Settings.Default Quality.1440p'),
    t('Settings.Player Settings.Default Quality.1080p'),
    t('Settings.Player Settings.Default Quality.720p'),
    t('Settings.Player Settings.Default Quality.480p'),
    t('Settings.Player Settings.Default Quality.360p'),
    t('Settings.Player Settings.Default Quality.240p'),
    t('Settings.Player Settings.Default Quality.144p'),
  ]
  const options = RESOLUTION_VALUES.map((value, index) => ({ value, name: names[index] }))
  return supportsAutoQuality()
    ? [...options, { value: 'auto', name: t('Settings.Player Settings.Default Quality.Auto') }]
    : options
}

function supportsAutoQuality() {
  return playbackEngineSupportsAutoQuality(store.getters.getVideoPlaybackEngine, store.getters.getBuiltInStreams)
}

/** @returns {Option[]} */
function localeOptions() {
  const names = /** @type {any} */ (process.env.LOCALE_NAMES)
  return [
    { value: 'system', name: t('Settings.General Settings.System Default') },
    ...allLocales.map((/** @type {string} */ value, /** @type {number} */ index) => ({
      value, name: `${names[index]} (${/** @type {any} */ (localeTranslationPercentages.value)[index]}%)`,
    })),
  ]
}

/**
 * @param {string} viewType the setting that pairs with the size
 * @param {boolean} isPhoneWidth
 */
function maxThumbnailSize(viewType, isPhoneWidth) {
  return isPhoneWidth && store.state.settings[viewType] !== 'list' ? PHONE_THUMBNAIL_MAX_SIZE : MAX_THUMBNAIL_SIZE
}

/**
 * The marks beside a setting, see FtSyncedSettingIndicator.vue,
 * FtPerformanceImpact.vue and FtNewSettingBadge.vue.
 * @param {string} id
 */
function marksOf(id) {
  // It has none in the WebView interface either.
  if (id === 'uiScale') return null
  const settings = store.state.settings
  const canSync = settings.syncServerEnabled && settings.syncServerToken !== '' && settings.syncServerPrivacyMode === 'enhanced' &&
    isSettingSyncable(id) && settings[settingSyncOption(id)]
  return {
    changed: JSON.stringify(settings[id]) !== JSON.stringify(/** @type {any} */ (DEFAULT_SETTINGS)[id]),
    synced: canSync ? isSettingSyncEnabled(settings, id) : null,
    profile: store.getters.isSettingProfileSpecificValue(id) ? store.getters.getActiveProfile?.name ?? '' : null,
    performanceImpact: settings.showPerformanceImpactIndicators ? getSettingPerformanceImpact(id) : null,
    isNew: settings.showNewSettingIndicators && /** @type {any} */ (process.env.NEW_SETTINGS).includes(id),
  }
}

/**
 * What a setting needs beyond its definition.
 * @param {any} setting
 * @param {{ path: string, isPhoneWidth: boolean }} page
 */
function describe(setting, { path, isPhoneWidth }) {
  const settings = store.state.settings
  const value = setting.effectiveValue?.(settings) ?? settings[setting.id]
  const editing = store.getters.getCustomThemeEditorOpen
  switch (setting.id) {
    case 'baseTheme': return { value, options: themeOptions(), disabled: editing }
    case 'systemLightTheme': return { value, options: systemThemeOptions('light'), disabled: editing }
    case 'systemDarkTheme': return { value, options: systemThemeOptions('dark'), disabled: editing }
    case 'mainColor':
    case 'secColor': return { value, options: colorOptions() }
    case 'uiScale': return { value, min: CAPACITOR_UI_SCALE_MIN, max: CAPACITOR_UI_SCALE_MAX, step: 5, unit: '%' }
    case 'thumbnailSize':
    case 'playlistThumbnailSize': {
      const max = maxThumbnailSize(setting.id === 'thumbnailSize' ? 'listType' : 'playlistViewType', isPhoneWidth)
      return { value: Math.min(value, max), min: MIN_THUMBNAIL_SIZE, max, step: THUMBNAIL_SIZE_STEP, unit: '%' }
    }
    case 'defaultPlayback':
      return { value, min: PLAYBACK_RATE_SLIDER_MIN, max: store.getters.getMaxVideoPlaybackRate, step: PLAYBACK_RATE_SLIDER_STEP, unit: 'x' }
    case 'defaultQuality':
      return { value: value === 'auto' && !supportsAutoQuality() ? getAutoQualityFallback() : value, options: qualityOptions() }
    case 'listType': {
      // While the page shown has its own view type, this changes that one
      // instead, since changing the global one would not change the page.
      const pageSetting = getPageListTypeSetting(path)
      if (pageSetting === null || settings[pageSetting] === '') return { value, options: viewTypeOptions() }
      const page = LIST_TYPE_PAGES.find(candidate => candidate.settingId === pageSetting)
      const options = viewTypeOptions()
      const global = options.find(option => option.value === settings.listType) ?? options[0]
      return {
        id: pageSetting,
        control: 'pageListType',
        // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -- static keys of the page definitions
        label: t('Settings.General Settings.Video View Type.For Page', { page: page ? t(page.labelKey) : '' }),
        value: settings[pageSetting],
        options: [
          { value: '', name: t('Settings.General Settings.Video View Type.Global Setting', { viewType: global.name }), icon: 'link' },
          ...options,
        ],
      }
    }
    case 'iconPack':
      return {
        value,
        options: [
          { value: 'material', name: t('Settings.Theme Settings.Icon Pack.Material Symbols') },
          { value: 'remix', name: t('Settings.Theme Settings.Icon Pack.Remix Icon') },
        ],
      }
    case 'playlistViewType': return { value, options: viewTypeOptions() }
    case 'currentLocale': return { value, options: localeOptions() }
    case 'region':
      return {
        value,
        options: store.getters.getRegionValues.map((/** @type {string} */ code, /** @type {number} */ index) => ({ value: code, name: store.getters.getRegionNames[index] })),
      }
  }
  const values = setting.values ?? Object.keys(setting.options ?? {})
  const icons = setting.optionIcons ? getOptionIcons(values, setting.optionIcons) : []
  // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -- static keys of the definitions
  const names = setting.optionLabels?.(t) ?? (setting.options && Object.values(setting.options).map(key => t(key)))
  return {
    value,
    disabled: setting.disabledWhen?.(settings) === true,
    options: names?.map((/** @type {string} */ name, /** @type {number} */ index) => ({ value: values[index], name, icon: iconName(icons[index]) })),
    min: setting.min,
    max: setting.max,
    step: setting.step,
    unit: setting.extension,
    offValue: setting.toggleValues?.[0],
    onValue: setting.toggleValues?.[1],
  }
}

/** @param {any} setting */
function isShown(setting) {
  const settings = store.state.settings
  if (setting.id === 'mainColor' || setting.id === 'secColor') {
    return !store.getters.getCustomThemeEditorOpen && !hasFixedThemeColors(shownTheme(settings))
  }
  if (setting.id === 'systemLightTheme' || setting.id === 'systemDarkTheme') return settings.baseTheme === 'system'
  if (setting.id === 'region') return store.getters.getRegionValues.length > 0
  // Parental controls must not bypass the password that locks Settings.
  return !setting.passwordProtected || store.getters.getSettingsPassword === ''
}

/** The start page is no quick setting, but the tutorial offers it. */
function describeLandingPage() {
  const pages = availableNavigationItems()
  return {
    id: 'landingPage',
    label: t('Settings.General Settings.Default Landing Page'),
    icon: 'location-dot',
    control: 'select',
    value: store.getters.getLandingPage,
    // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -- static keys of the navigation items
    options: pages.map(page => ({ value: page.id, name: t(page.labelKey), icon: page.icon })),
  }
}

/** @param {string} id */
function tooltipOf(id) {
  switch (id) {
    case 'useDeArrowTitles': return t('Tooltips.SponsorBlock Settings.UseDeArrowTitles')
    case 'useDeArrowThumbnails': return t('Tooltips.SponsorBlock Settings.UseDeArrowThumbnails')
    default: return undefined
  }
}

export const quickSettingSlices = {
  /** Controls for settings by their IDs, for places that offer a few of them. @param {{ ids: string[] }} input */
  'shell.settingControls': ({ ids }) => {
    const catalog = new Map(createQuickSettingCatalog(t, false, true, false, true).map(setting => [setting.id, setting]))
    return ids.flatMap(/** @returns {any[]} */ id => {
      if (id === 'landingPage') return [{ ...describeLandingPage(), marks: marksOf(id) }]
      const setting = /** @type {any} */ (catalog.get(id))
      if (!setting || !isShown(setting)) return []
      return [{ id, label: setting.label, icon: iconName(setting.icon), control: setting.control, tooltip: tooltipOf(id), marks: marksOf(id), ...describe(setting, { path: '', isPhoneWidth: true }) }]
    })
  },
  /** @param {{ path?: string, isPhoneWidth?: boolean }} input the page shown, whose own view type can take the place of the global one */
  'shell.quickSettings': ({ path = '', isPhoneWidth = true }) => {
    const catalog = new Map(createQuickSettingCatalog(t, false, true, false, true).map(setting => [setting.id, setting]))
    const titles = createQuickSettingSections(t)
    /** @type {any[]} */
    const sections = []
    for (const id of store.getters.getQuickSettings) {
      const setting = /** @type {any} */ (catalog.get(id))
      if (!setting || !isShown(setting)) continue
      if (sections.at(-1)?.id !== setting.section) {
        const title = /** @type {any} */ (titles.get(setting.section))
        sections.push({
          id: setting.section,
          label: id === 'useProxy' ? t('Settings.Proxy Settings.Proxy Settings') : title.label,
          icon: iconName(title.icon),
          settings: [],
        })
      }
      const shown = { id, label: setting.label, icon: iconName(setting.icon), control: setting.control, ...describe(setting, { path, isPhoneWidth }) }
      // The page's own view type can take the place of the setting.
      sections.at(-1).settings.push({ ...shown, marks: marksOf(shown.id) })
    }
    for (const section of sections) {
      section.settings.forEach((/** @type {any} */ setting, /** @type {number} */ index) => {
        setting.isPaired = isQuickSettingPaired(section.settings, index)
        if (setting.control === 'pageListType') setting.control = 'select'
      })
    }
    return sections
  },
}

export const quickSettingApi = {
  /** @param {{ id: string, value: any }} input */
  'shell.setQuickSetting': ({ id, value }) => Promise.all([
    // Hiding all recommendations also stops playing them next. At once, as another profile can be active when the first one is saved.
    id === 'hideRecommendedVideos' && value && saveSetting('playNextVideo', false),
    saveSetting(id, value),
  ]),
  /** Region names load with the first settings that show them. */
  'shell.loadRegions': () => store.dispatch('getRegionData', i18n.global.locale.value),
  /** @param {{ watchPageColumns: number }} input how many columns of panels fit beside a video on the whole screen in landscape */
  'shell.screen': ({ watchPageColumns }) => setScreenColumns(watchPageColumns),
  /** @param {{ isDark: boolean, isSystemDark: boolean }} input the theme on screen, which picks screenshots and theme choices */
  'shell.appearance': ({ isDark, isSystemDark }) => {
    systemDark.value = isSystemDark
    document.body.style.setProperty('--native-color-scheme', isDark ? 'dark' : 'light')
  },
}
