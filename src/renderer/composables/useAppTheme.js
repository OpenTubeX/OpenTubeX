import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core'

import { MATERIAL_SYSTEM_SEED, MATERIAL_THEME_VALUES, normalizeSystemAccentColor } from '../../materialThemeConstants.js'
import { SIGNAL_THEME_VALUES } from '../../signalTheme.js'
import { resolveBaseTheme, resolveSystemThemeSettings } from '../../appearanceSettings'
import {
  androidDynamicColors,
  desktopSystemAccentColor,
  ensureMaterialThemeLoaded,
  getAndroidDynamicColors,
  initializeAndroidDynamicColors,
  isMaterialThemeLoaded,
  onAndroidDynamicColorsChanged
} from '../helpers/dynamicColors'
import { setAndroidSystemBarsBackground } from '../helpers/androidUi'
import {
  applyThemeToDocument,
  getThemeBackground,
  getThemePrimaryColor,
  handleCustomThemeUpdated,
  isThemeApplied,
} from '../helpers/customTheme'
import { repairSystemThemeSettings } from '../helpers/customThemeSync'
import { updateAppIcon, updateTrayIcon } from '../helpers/desktopIcons'
import { calculateColorLuminance, resolveColor } from '../helpers/colors'
import { cacheStartupAppearance, isStartupRevealPending, whenStartupSplashHidden } from '../helpers/startupSplash'
import { revealTheme } from '../helpers/themeReveal'
import { settingWritesSettled } from '../store/modules/settings'

/**
 * Applies the app theme to the document and follows the theme settings, the
 * system color scheme, and the system accent and dynamic colors. It also
 * updates the theme-colored tray and app icons, the Android system bars, and
 * the appearance cached for the next startup splash.
 * @param {object} options
 * @param {import('vuex').Store} options.store
 */
export function useAppTheme({ store }) {
  const isElectron = process.env.IS_ELECTRON
  const isCapacitor = process.env.IS_CAPACITOR

  /** @type {import('vue').ComputedRef<string>} */
  const baseTheme = computed(() => store.getters.getBaseTheme)
  let removeCustomThemeListener = () => {}
  let customThemesLoaded = false
  const systemColorScheme = window.matchMedia('(prefers-color-scheme: dark)')
  const systemUsesDarkTheme = ref(systemColorScheme.matches)
  systemColorScheme.addEventListener('change', handleSystemColorSchemeChange)

  if (isCapacitor) {
    let dynamicColorsListener
    let disposed = false
    const receiveColors = (colors) => {
      if (disposed) return
      androidDynamicColors.value = colors
      const theme = getShownTheme()
      if (MATERIAL_THEME_VALUES.includes(theme) ||
        (SIGNAL_THEME_VALUES.includes(theme) && store.getters.getSignalAccentColor === MATERIAL_SYSTEM_SEED)) updateTheme()
    }
    onMounted(() => {
      whenStartupSplashHidden(async () => {
        if (disposed) return
        try {
          dynamicColorsListener = await onAndroidDynamicColorsChanged(receiveColors)
          if (disposed) {
            await dynamicColorsListener?.remove()
            return
          }
          receiveColors(await getAndroidDynamicColors())
        } catch (error) {
          console.error('Failed to load Android dynamic colors:', error)
        }
      })
    })
    onBeforeUnmount(() => {
      disposed = true
      dynamicColorsListener?.remove()
    })
  }

  if (isElectron) {
    let disposed = false
    let receivedUpdate = false
    const receiveAccent = color => {
      if (disposed) return
      desktopSystemAccentColor.value = normalizeSystemAccentColor(color)
      if (baseTheme.value === 'dynamic' || [store.getters.getMaterialSeedColor, store.getters.getSignalAccentColor].includes(MATERIAL_SYSTEM_SEED)) updateTheme()
    }
    const removeListener = window.ftElectron.handleSystemAccentColorUpdated(color => {
      receivedUpdate = true
      receiveAccent(color)
    })
    window.ftElectron.getSystemAccentColor().then(color => {
      if (!receivedUpdate) receiveAccent(color)
    }).catch(error => console.error('Failed to load system accent color:', error))
    onBeforeUnmount(() => {
      disposed = true
      removeListener()
    })
  }

  /** @type {import('vue').ComputedRef<string>} */
  const mainColor = computed(() => store.getters.getMainColor)
  /** @type {import('vue').ComputedRef<string>} */
  const secColor = computed(() => store.getters.getSecColor)

  // Settings that change together, such as those of another profile, are one theme change.
  watch([
    baseTheme,
    mainColor,
    secColor,
    () => store.getters.getMaterialSeedColor,
    () => store.getters.getSignalAccentColor,
    () => store.getters.getSystemLightTheme,
    () => store.getters.getSystemDarkTheme,
  ], async ([theme], [previousTheme]) => {
    if (followsSystemScheme(theme) && !followsSystemScheme(previousTheme)) await releaseColorScheme()
    updateTheme()
  })
  watch(() => store.getters.getHideStartupSplash, cacheNextStartupAppearance)
  watch(() => store.getters.getCustomThemes, cacheNextStartupAppearance)
  // The own settings of the profile switched to, or those sync or a restore
  // gave the active profile, can name a deleted custom theme. Only the shown
  // settings repair them.
  watch(() => [
    store.state.settings.profileSettingsState.applied,
    store.getters.getBaseTheme,
    store.getters.getSystemLightTheme,
    store.getters.getSystemDarkTheme,
    store.getters.getMainColor,
    store.getters.getSecColor,
  ], () => {
    if (!customThemesLoaded) return
    sanitizeAppearanceSettings(store.getters.getCustomThemes, true).catch(error => console.error(error))
  })

  let appearanceSettingsReady = false
  watch(() => store.getters.getTrayIconPreset, refreshTrayIcon)
  watch(() => store.getters.getAppIconPreset, refreshAppIcon)

  function refreshTrayIcon() {
    if (isElectron && appearanceSettingsReady) {
      updateTrayIcon(store.getters.getTrayIconPreset).catch(error => console.error('Unable to update tray icon', error))
    }
  }

  function refreshAppIcon() {
    if (isElectron && appearanceSettingsReady) {
      updateAppIcon(store.getters.getAppIconPreset).catch(error => console.error('Unable to update app icon', error))
    }
  }

  /** @param {string} theme */
  function followsSystemScheme(theme) {
    return theme === 'system' || theme === 'dynamic'
  }

  /**
   * A fixed theme forces its color scheme on Electron's windows and on Android's
   * WebView, which then report it as the system's. Waits until they follow the
   * system again, so its other theme does not show first.
   */
  async function releaseColorScheme() {
    if (isElectron) {
      // The main process does this before it answers.
      await settingWritesSettled()
    } else if (isCapacitor && Capacitor.getPlatform() === 'android' && appearanceSettingsReady) {
      // The theme still has to apply if this fails.
      await setAndroidSystemBarsBackground(getComputedStyle(document.body).getPropertyValue('--bg-color').trim(), true)
        .catch(error => console.error('Failed to release the color scheme:', error))
      // A changed scheme applies the theme by itself, but nothing tells that it stays.
      await new Promise(resolve => setTimeout(resolve, 150))
    }
    // The change event only follows with the next frame.
    systemUsesDarkTheme.value = systemColorScheme.matches
  }

  /** The theme that the base theme setting stands for in the current color scheme. */
  function getShownTheme() {
    if (baseTheme.value !== 'system') return baseTheme.value
    return systemUsesDarkTheme.value ? store.getters.getSystemDarkTheme : store.getters.getSystemLightTheme
  }

  /** The arguments that apply the shown theme to the document. */
  function getThemeArguments() {
    const theme = getShownTheme()
    return /** @type {const} */ ([
      theme, mainColor.value, secColor.value, findCustomTheme(theme),
      store.getters.getMaterialSeedColor, store.getters.getSignalAccentColor
    ])
  }

  let themeChangePending = false

  /** @param {{ startup?: boolean }} [options] whether this shows the saved theme on startup, rather than a change */
  async function updateTheme({ startup = false } = {}) {
    // Keep Android's cached native background until the saved theme is known.
    // Applying the store's temporary system default can otherwise flash white.
    if (isCapacitor && Capacitor.getPlatform() === 'android' && !appearanceSettingsReady) return
    if (MATERIAL_THEME_VALUES.includes(getShownTheme()) && !isMaterialThemeLoaded()) {
      ensureMaterialThemeLoaded().then(() => updateTheme({ startup }))
      return
    }
    // The pending change applies the latest theme.
    if (themeChangePending) return
    if (!isThemeApplied(...getThemeArguments())) {
      // The color picker previews colors while they are dragged, which a reveal would lag behind.
      const showsAtOnce = startup || !appearanceSettingsReady || isStartupRevealPending() ||
        document.querySelector('.colorPickerPopover') !== null
      if (showsAtOnce) {
        applyThemeToDocument(...getThemeArguments())
      } else {
        themeChangePending = true
        await revealTheme(() => {
          themeChangePending = false
          // Otherwise a Material theme chosen meanwhile applies once it has loaded.
          if (!MATERIAL_THEME_VALUES.includes(getShownTheme()) || isMaterialThemeLoaded()) applyThemeToDocument(...getThemeArguments())
        })
      }
    }
    if (!startup) cacheNextStartupAppearance()
    if (store.getters.getTrayIconPreset === 'theme') refreshTrayIcon()
    if (store.getters.getAppIconPreset === 'theme') refreshAppIcon()
    updateSystemBarsStyle()
  }

  function findCustomTheme(theme) {
    const customThemes = store.getters.getCustomThemes
    return customThemes.find(({ id }) => `custom:${id}` === theme) ??
      (theme === 'custom' ? customThemes[0] : null) ?? null
  }

  // The splash paints before the settings load. Electron's main process reads
  // the background from them; the primary color and Capacitor's whole
  // appearance come from this cache.
  function cacheNextStartupAppearance() {
    if (!(isElectron || isCapacitor) || !appearanceSettingsReady) return
    const lightTheme = baseTheme.value === 'system' ? store.getters.getSystemLightTheme : baseTheme.value
    const darkTheme = baseTheme.value === 'system' ? store.getters.getSystemDarkTheme : baseTheme.value
    if ((MATERIAL_THEME_VALUES.includes(lightTheme) || MATERIAL_THEME_VALUES.includes(darkTheme)) && !isMaterialThemeLoaded()) {
      ensureMaterialThemeLoaded().then(() => cacheNextStartupAppearance())
      return
    }
    const appearance = (dark) => {
      const theme = baseTheme.value === 'system'
        ? (dark ? store.getters.getSystemDarkTheme : store.getters.getSystemLightTheme)
        : baseTheme.value
      const seed = store.getters.getMaterialSeedColor
      const background = getThemeBackground(theme, store.getters.getCustomThemes, dark, seed)
      const primary = getThemePrimaryColor(
        theme, mainColor.value, secColor.value, findCustomTheme(theme), seed, store.getters.getSignalAccentColor, dark
      )
      return { background, dark: calculateColorLuminance(background) !== '#000000', primary }
    }
    cacheStartupAppearance({
      light: appearance(false),
      dark: appearance(true),
      hideSplash: store.getters.getHideStartupSplash
    })
  }

  function updateSystemBarsStyle() {
    if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('SystemBars')) return

    // Native video needs a transparent WebView; use the theme backdrop behind it.
    const bodyStyle = getComputedStyle(document.body)
    const backgroundColor = bodyStyle.getPropertyValue('--bg-color').trim() || bodyStyle.backgroundColor
    const usesDarkIcons = calculateColorLuminance(backgroundColor) === '#000000'
    Promise.all([
      setAndroidSystemBarsBackground(backgroundColor, followsSystemScheme(baseTheme.value)),
      SystemBars.setStyle({
        style: usesDarkIcons ? SystemBarsStyle.Light : SystemBarsStyle.Dark
      })
    ]).catch((error) => {
      console.error('Failed to update system bar style:', error)
    })
  }

  /**
   * Replaces theme settings that name missing custom themes and invalid colors.
   * @param {object[]} customThemes
   * @param {boolean} [profileOnly] only those the active profile replaces with
   *   its own values. The main process repairs the shared ones.
   */
  async function sanitizeAppearanceSettings(customThemes, profileOnly = false) {
    const replaced = store.state.settings.profileSettingsState.shared
    const systemThemes = resolveSystemThemeSettings({
      systemLightTheme: store.getters.getSystemLightTheme,
      systemDarkTheme: store.getters.getSystemDarkTheme,
    }, customThemes)
    const settings = [
      ['BaseTheme', resolveBaseTheme(store.getters.getBaseTheme, 'system', customThemes)],
      ['SystemLightTheme', systemThemes.systemLightTheme],
      ['SystemDarkTheme', systemThemes.systemDarkTheme],
      ['MainColor', resolveColor(store.getters.getMainColor, 'Red')],
      ['SecColor', resolveColor(store.getters.getSecColor, 'Blue')],
    ]

    await Promise.all(settings.map(([name, value]) => {
      if (profileOnly && !Object.hasOwn(replaced, name.charAt(0).toLowerCase() + name.slice(1))) return null
      return store.getters[`get${name}`] === value ? null : store.dispatch('repairShownSetting', { settingId: name.charAt(0).toLowerCase() + name.slice(1), value })
    }))
  }

  function handleSystemColorSchemeChange(event) {
    systemUsesDarkTheme.value = event.matches
    if (followsSystemScheme(baseTheme.value)) updateTheme()
  }

  /**
   * Applies the saved appearance once startup has loaded the settings and the
   * custom themes, which repair theme selections that name missing themes.
   * Until then, the theme is not cached for the next startup, and Android
   * keeps its cached native background.
   * @param {object[] | null} themes null if they failed to load
   */
  async function applySavedAppearance(themes) {
    if (themes !== null) {
      try {
        store.commit('setCustomThemes', themes)
        customThemesLoaded = true
        if (baseTheme.value === 'custom' && themes.length > 0) {
          await store.dispatch('repairShownSetting', { settingId: 'baseTheme', value: `custom:${themes[0].id}` })
        }
        await sanitizeAppearanceSettings(themes)
      } catch (error) {
        console.error('Failed to load custom theme:', error)
      }
    }
    removeCustomThemeListener = handleCustomThemeUpdated(async (themes) => {
      store.commit('setCustomThemes', themes)
      customThemesLoaded = true
      // A later update can commit newer themes while this one repairs settings.
      await repairSystemThemeSettings(store, store.getters.getCustomThemes)
      // Another window can have deleted a custom theme of the active profile's own settings.
      await sanitizeAppearanceSettings(store.getters.getCustomThemes, true)
      updateTheme()
    })
    appearanceSettingsReady = true
    const initialTheme = getShownTheme()
    const needsDynamicColors = isCapacitor && !process.env.IS_IOS && (
      initialTheme === 'dynamic' ||
      (MATERIAL_THEME_VALUES.includes(initialTheme) && store.getters.getMaterialSeedColor === MATERIAL_SYSTEM_SEED) ||
      (SIGNAL_THEME_VALUES.includes(initialTheme) && store.getters.getSignalAccentColor === MATERIAL_SYSTEM_SEED)
    )
    if (needsDynamicColors) {
      await initializeAndroidDynamicColors().catch(error => {
        console.error('Failed to load initial Android dynamic colors:', error)
      })
    }
    if (MATERIAL_THEME_VALUES.includes(initialTheme)) {
      await ensureMaterialThemeLoaded()
    }
    updateTheme({ startup: true })
    if (store.getters.getTrayIconPreset !== 'theme') refreshTrayIcon()
    if (store.getters.getAppIconPreset !== 'theme') refreshAppIcon()
  }

  /** Stops following custom theme updates and the system color scheme. */
  function disposeAppTheme() {
    removeCustomThemeListener()
    systemColorScheme.removeEventListener('change', handleSystemColorSchemeChange)
  }

  return {
    updateTheme,
    cacheNextStartupAppearance,
    applySavedAppearance,
    disposeAppTheme,
  }
}
