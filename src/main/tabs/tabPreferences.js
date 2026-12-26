import {
  DEFAULT_LANDING_PAGE,
  LEGACY_DEFAULT_LANDING_PAGE,
  resolveLandingPage,
} from '../../constants.js'
import {
  navigationItemsFromLegacySettings,
  normalizeNavigationItems,
} from '../../navigationItems.js'
import { filterAvailableNavigationItems } from '../../navigationAvailability.js'
import { isTwitchPageEnabled } from '../../disabledPlatforms.js'
import * as baseHandlers from '../../datastores/handlers/base.js'
import { canHaveOwnSettings, profileSettingsId } from '../../profileSettings.js'
import { isPlainObject } from '../../sharedUtils.js'
import { normalizeRoutePath } from './tabRoutes.js'
import { readSetting, readSettings, settingValue } from '../settings.js'

export const DEFAULT_NEW_TAB_POSITION = 'afterCurrentInOrder'
const VALID_NEW_TAB_POSITIONS = new Set(['end', 'afterCurrent', 'afterCurrentInOrder'])
const DEFAULT_TAB_CLOSE_FOCUS = 'lastActiveTab'
const VALID_TAB_CLOSE_FOCUS = new Set(['lastActiveTab', 'previousTab', 'nextTab'])
// Closing a tab has to pick the replacement synchronously, so the preference is
// cached here instead of being read from the settings store on every close.
let tabCloseFocus = DEFAULT_TAB_CLOSE_FOCUS
// Tab creation is also synchronous after its placement preferences have loaded.
// Cache whether silence skipping should start enabled for newly-created tabs.
let enableSkipSilenceByDefault = false
let showSkipSilenceButton = false

/**
 * @param {unknown} value
 * @returns {'end' | 'afterCurrent' | 'afterCurrentInOrder'}
 */
export function normalizeNewTabPosition(value) {
  return VALID_NEW_TAB_POSITIONS.has(value)
    ? value
    : DEFAULT_NEW_TAB_POSITION
}

/**
 * @param {unknown} value
 * @returns {'lastActiveTab' | 'previousTab' | 'nextTab'}
 */
export function normalizeTabCloseFocus(value) {
  return VALID_TAB_CLOSE_FOCUS.has(value)
    ? value
    : DEFAULT_TAB_CLOSE_FOCUS
}

/**
 * @param {unknown} value
 */
export function setTabCloseFocus(value) {
  tabCloseFocus = normalizeTabCloseFocus(value)
}

/**
 * @returns {'lastActiveTab' | 'previousTab' | 'nextTab'}
 */
export function getTabCloseFocus() {
  return tabCloseFocus
}

/**
 * @param {unknown} value
 */
export function setEnableSkipSilenceByDefault(value) {
  enableSkipSilenceByDefault = value === true
}

/**
 * @param {unknown} value
 */
export function setShowSkipSilenceButton(value) {
  showSkipSilenceButton = value === true
}

/**
 * @returns {boolean} whether newly-created tabs start with silence skipping enabled
 */
export function getNewTabSkipSilence() {
  return showSkipSilenceButton && enableSkipSilenceByDefault
}

// Turning tabs off, or the TV layout, which has no tab bar, leaves each window
// with the tab it shows. Cached like the close focus, as tab creation checks it.
let enableTabs = true
let tvLayout = false

/**
 * @param {'enableMobileTabs' | 'tvLayout'} settingId
 * @param {unknown} value
 */
export function setTabsSetting(settingId, value) {
  if (settingId === 'enableMobileTabs') enableTabs = value !== false
  else tvLayout = value === true
}

/** Like the renderer's `getTabsEnabled` */
export function areTabsEnabled() {
  return enableTabs && !tvLayout
}

/** Loads the preferences above, which closing and creating tabs read synchronously. */
export async function loadTabPreferences() {
  try {
    const settings = await readSettings(['tabCloseFocus', 'showSkipSilenceButton', 'enableSkipSilenceByDefault', 'enableMobileTabs', 'tvLayout'])
    setTabCloseFocus(settings.tabCloseFocus)
    setShowSkipSilenceButton(settings.showSkipSilenceButton)
    setEnableSkipSilenceByDefault(settings.enableSkipSilenceByDefault)
    setTabsSetting('enableMobileTabs', settings.enableMobileTabs)
    setTabsSetting('tvLayout', settings.tvLayout)
  } catch (error) {
    console.error('Failed to load the tab preferences:', error)
  }
}

/**
 * @param {string} settingId
 * @returns {Promise<any>} undefined when it can't be read
 */
async function readPreference(settingId) {
  try {
    return await readSetting(settingId)
  } catch (error) {
    console.error(`Failed to load the ${settingId} preference:`, error)
  }
}

/**
 * @returns {Promise<'end' | 'afterCurrent' | 'afterCurrentInOrder'>}
 */
export async function getStoredNewTabPosition() {
  return normalizeNewTabPosition(await readPreference('newTabPosition'))
}

/**
 * The own settings of the profile a window shows when it opens, its default
 * profile, until its renderer reports the active profile's.
 * @returns {Promise<Record<string, unknown>>}
 */
export async function getStoredStartupProfileSettings() {
  try {
    const defaultProfile = await readSetting('defaultProfile')
    if (!canHaveOwnSettings(defaultProfile)) return {}
    const settings = (await baseHandlers.settings._findOne(profileSettingsId(defaultProfile)))?.value
    return isPlainObject(settings) ? settings : {}
  } catch (error) {
    console.error('Failed to load the default profile\'s own settings:', error)
    return {}
  }
}

/**
 * @param {Record<string, unknown>} [profileSettings] the own settings of the
 *   window's active profile, which replace the saved ones
 * @returns {Promise<string>}
 */
export async function getStoredLandingRoute(profileSettings = {}) {
  try {
    // Saved settings from older versions are converted on the first read.
    await baseHandlers.settings.migrate()
    /** @type {Record<string, { value: any } | null | undefined>} */
    const saved = Object.fromEntries(await Promise.all([
      'landingPage',
      'navigationItems',
      'hidePlaylists',
      'backendPreference',
      'backendFallback',
      'rememberHistory',
      'enableWatchStats',
      'enableTwitchPage',
      'disabledPlatforms',
      'enableTimestampNotes',
    ].map(async settingId => [settingId, Object.hasOwn(profileSettings, settingId)
      ? { value: profileSettings[settingId] }
      : await baseHandlers.settings._findOne(settingId)])))

    let landingPage = saved.landingPage?.value
    if (typeof landingPage !== 'string' || landingPage.length === 0) {
      const [settings, profiles] = await Promise.all([
        baseHandlers.settings.find(),
        baseHandlers.profiles.find(),
      ])
      landingPage = settings.length > 0 || profiles.length > 0
        ? LEGACY_DEFAULT_LANDING_PAGE
        : DEFAULT_LANDING_PAGE
    }

    const configuredPages = saved.navigationItems == null
      ? navigationItemsFromLegacySettings({ hidePlaylists: saved.hidePlaylists?.value })
      : normalizeNavigationItems(saved.navigationItems.value)
    const supportsLocalApi = !!process.env.SUPPORTS_LOCAL_API
    const availablePages = filterAvailableNavigationItems(configuredPages, {
      supportsLocalApi,
      backendPreference: settingValue('backendPreference', saved.backendPreference),
      backendFallback: settingValue('backendFallback', saved.backendFallback) === true,
      showWatchStats: settingValue('rememberHistory', saved.rememberHistory) &&
        settingValue('enableWatchStats', saved.enableWatchStats),
      // Electron always has yt-dlp
      supportsYtDlp: true,
      enableTwitchPage: isTwitchPageEnabled(saved.enableTwitchPage?.value, saved.disabledPlatforms?.value),
      enableTimestampNotes: saved.enableTimestampNotes?.value === true,
    })

    return normalizeRoutePath(resolveLandingPage(landingPage, availablePages))
  } catch (error) {
    console.error('Failed to load landing page preference:', error)
    return `/${LEGACY_DEFAULT_LANDING_PAGE}`
  }
}

/**
 * @returns {Promise<boolean>} whether closing every tab of a window also closes the window
 */
export async function getStoredCloseWindowWithLastTab() {
  return await readPreference('closeWindowWithLastTab') !== false
}

/**
 * @returns {Promise<boolean>} whether "Open in a New Tab" switches to the new tab
 */
export async function getStoredSwitchToNewTabs() {
  return await readPreference('switchToNewTabs') === true
}

/**
 * @returns {Promise<boolean>}
 */
export async function getStoredRememberTabNavigationHistory() {
  return await readPreference('rememberTabNavigationHistory') === true
}
