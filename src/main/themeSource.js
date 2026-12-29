import { nativeTheme } from 'electron'

import { BASE_THEME_BACKGROUND_COLORS, DARK_BASE_THEMES, DEFAULT_SYSTEM_THEMES, LIGHT_BASE_THEMES } from '../constants'
import { resolveSystemTheme } from '../appearanceSettings'
import { isCustomThemeValue } from '../customTheme'
import { materialColorScheme, materialSeedPalette } from '../materialTheme.js'
import { MATERIAL_SYSTEM_SEED, MATERIAL_THEME_VALUES, materialThemeMode } from '../materialThemeConstants.js'
import { readSetting, settingValue } from './settings'
import { getSystemAccentColor } from './systemInfoIpc'
import { TabManager } from './tabs/TabManager'

/**
 * Follows the base themes that the windows show with the native theme, and
 * gives new windows the background of their theme.
 * @param {object} options
 * @param {() => Promise<object[]>} options.loadCustomThemes
 * @param {(value: string) => Promise<{ isDark?: boolean, colors: { background?: string } } | null>} options.getSelectedCustomTheme
 */
export function setupThemeSource({ loadCustomThemes, getSelectedCustomTheme }) {
  let baseThemeRequest = 0

  /**
   * @param {unknown} baseTheme
   * @returns {Promise<'light' | 'dark' | 'system'>}
   */
  async function themeSourceOf(baseTheme) {
    if (typeof baseTheme !== 'string') return 'system'
    if (isCustomThemeValue(baseTheme)) return (await getSelectedCustomTheme(baseTheme))?.isDark ? 'dark' : 'light'
    return LIGHT_BASE_THEMES.includes(baseTheme) ? 'light' : DARK_BASE_THEMES.includes(baseTheme) ? 'dark' : 'system'
  }

  /**
   * Sets the native theme source, which native controls and the system color
   * scheme of every window follow, from the base theme each window shows: the
   * own one of its active profile, or the saved one. Windows that show
   * different ones keep following the system, so the System theme still
   * detects it.
   * @param {unknown} savedBaseTheme
   */
  async function applyBaseTheme(savedBaseTheme) {
    if (typeof savedBaseTheme !== 'string') return
    const request = ++baseThemeRequest
    const shown = [...TabManager.getAll()]
      .filter(manager => !manager.browserWindow.isDestroyed())
      .map(({ profileSettings }) => profileSettings && Object.hasOwn(profileSettings, 'baseTheme') ? profileSettings.baseTheme : savedBaseTheme)
    const sources = new Set(await Promise.all((shown.length > 0 ? shown : [savedBaseTheme]).map(themeSourceOf)))
    // A newer theme can have been applied while a custom one loaded.
    if (request === baseThemeRequest) nativeTheme.themeSource = sources.size === 1 ? [...sources][0] : 'system'
  }

  async function applyShownBaseThemes() {
    await applyBaseTheme(await readSetting('baseTheme'))
  }

  /**
   * The background color of a new window's theme, which it shows until the
   * renderer paints, most prominently during the initial app load. It is the
   * --bg-color of the theme.
   * @param {(key: string) => Promise<{ value?: unknown } | null>} findSetting
   * @param {boolean} systemDark
   * @param {Promise<{ value?: unknown } | null>} baseThemeSetting
   * @returns {Promise<string>}
   */
  async function getWindowBackground(findSetting, systemDark, baseThemeSetting) {
    const defaultBackground = () =>
      BASE_THEME_BACKGROUND_COLORS[DEFAULT_SYSTEM_THEMES[systemDark ? 'dark' : 'light']]
    try {
      let theme = settingValue('baseTheme', await baseThemeSetting)
      if (theme === 'system') {
        const classification = systemDark ? 'dark' : 'light'
        const selected = await findSetting(
          classification === 'dark' ? 'systemDarkTheme' : 'systemLightTheme'
        )
        const customThemes = isCustomThemeValue(selected?.value) ? await loadCustomThemes() : []
        theme = resolveSystemTheme(selected?.value, classification, customThemes)
      }

      if (isCustomThemeValue(theme)) {
        return (await getSelectedCustomTheme(theme))?.colors.background ?? defaultBackground()
      }
      if (MATERIAL_THEME_VALUES.includes(theme)) {
        const mode = materialThemeMode(theme, systemDark)
        if (mode === 'black') return '#000000'
        const seed = settingValue('materialSeedColor', await findSetting('materialSeedColor'))
        const color = theme === 'dynamic' || seed === MATERIAL_SYSTEM_SEED ? getSystemAccentColor() ?? seed : seed
        return materialColorScheme(materialSeedPalette(color), mode === 'dark').surface
      }
      return BASE_THEME_BACKGROUND_COLORS[theme] ?? defaultBackground()
    } catch (error) {
      console.error(error)
      // Default to nativeTheme settings if nothing is found.
      return defaultBackground()
    }
  }

  return { applyBaseTheme, applyShownBaseThemes, getWindowBackground }
}
