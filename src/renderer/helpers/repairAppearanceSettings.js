import { resolveBaseTheme, resolveSystemThemeSettings } from '../../appearanceSettings.js'
import { resolveColor } from './colors.js'

/**
 * Replaces theme settings that name missing custom themes and invalid colors.
 * @param {import('vuex').Store<any>} store
 * @param {object[]} customThemes
 * @param {boolean} [profileOnly] only those the active profile replaces with
 *   its own values. The main process repairs the shared ones.
 */
export async function repairAppearanceSettings(store, customThemes, profileOnly = false) {
  const replaced = store.state.settings.profileSettingsState.shared
  const systemThemes = resolveSystemThemeSettings({
    systemLightTheme: store.getters.getSystemLightTheme,
    systemDarkTheme: store.getters.getSystemDarkTheme,
  }, customThemes)
  const settings = {
    baseTheme: resolveBaseTheme(store.getters.getBaseTheme, 'system', customThemes),
    ...systemThemes,
    mainColor: resolveColor(store.getters.getMainColor, 'Red'),
    secColor: resolveColor(store.getters.getSecColor, 'Blue'),
  }

  await Promise.all(Object.entries(settings).map(([settingId, value]) => {
    if (profileOnly && !Object.hasOwn(replaced, settingId)) return null
    const shown = store.getters[`get${settingId.charAt(0).toUpperCase()}${settingId.slice(1)}`]
    return shown === value ? null : store.dispatch('repairShownSetting', { settingId, value })
  }))
}
