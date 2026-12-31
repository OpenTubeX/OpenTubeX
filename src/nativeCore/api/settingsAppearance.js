// @ts-check
// The theme gallery's modes, custom themes and the themes that others shared,
// like ThemeGallery.vue, CustomThemeEditor.vue and ThemeDiscovery.vue. The
// colors of themes come from api/theme.js.
import { getThemeClassification, hasFixedThemeColors, toEditableCustomTheme } from '../../appearanceSettings.js'
import { BUILTIN_BASE_THEME_TRANSLATION_KEYS, BUILTIN_BASE_THEME_VALUES } from '../../constants.js'
import {
  cloneDefaultCustomTheme, CUSTOM_THEME_BLURS, CUSTOM_THEME_COLORS, CUSTOM_THEME_EDITABLE_COLORS,
  customThemeIdFromValue, customThemeValue, normalizeCustomTheme,
} from '../../customTheme.js'
import { materialColorScheme, materialSeedPalette } from '../../materialTheme.js'
import { MATERIAL_SEED_PRESETS, MATERIAL_SYSTEM_SEED, MATERIAL_THEME_VALUES } from '../../materialThemeConstants.js'
import { deleteCustomTheme, loadCustomThemes, saveCustomTheme } from '../../renderer/helpers/customTheme.js'
import { androidDynamicColors, getMaterialPalette, registerMaterialTheme } from '../../renderer/helpers/dynamicColors.js'
import { loadThemeFeed } from '../../renderer/helpers/themeDiscovery.js'
import store from '../../renderer/store/index'
import { SIGNAL_THEME_VALUES } from '../../signalTheme.js'
import { offerFile, readPickedFile } from './settingsFiles.js'
import { saveSetting, settingsScope } from './settingsSave.js'
import { errorText, t, toastDone, toastError } from './settingsText.js'

const SHARE_ADDRESS = 'https://github.com/OpenTubeX/OpenTubeX/discussions/new'
const FEED_TIMEOUT_MS = 20_000

/** The editor's colors that follow the main and the secondary color of the theme it starts from. */
const MAIN_COLOR_KEYS = ['primary', 'primaryHover', 'primaryActive', 'textWithPrimary', 'selectionBackground', 'selectionText']
const SECONDARY_COLOR_KEYS = ['accent', 'accentHover', 'accentActive', 'accentLight', 'textWithAccent', 'link']

/** System default and Dynamic colors follow the system; every other theme is either light or dark. */
function themeMode() {
  const theme = store.getters.getBaseTheme
  if (theme === 'system' || theme === 'dynamic') return 'system'
  return getThemeClassification(theme, store.getters.getCustomThemes) ?? 'system'
}

/** The theme each side has, also while only the other one shows. */
function themeOfSide(/** @type {'light' | 'dark'} */ side) {
  if (themeMode() === side) return store.getters.getBaseTheme
  return side === 'light' ? store.getters.getSystemLightTheme : store.getters.getSystemDarkTheme
}

/** The settings that color a theme: a main and secondary color, one accent color, or none. @param {string} theme */
function accentsOf(theme) {
  if (MATERIAL_THEME_VALUES.includes(theme)) return 'material'
  if (SIGNAL_THEME_VALUES.includes(theme)) return 'signal'
  return hasFixedThemeColors(theme) ? null : 'colors'
}

/** @param {string} message @param {unknown} error */
function toastFailure(message, error) {
  console.error(message, error)
  toastError(`${message}: ${errorText(error)}`)
}

/** @type {Map<string, any>} themes of the feed by their ID */
const sharedThemes = new Map()

/** The feed of shared themes with what the app would do with each. */
function describeShared(/** @type {any} */ entry) {
  const { theme } = entry
  const installed = store.getters.getCustomThemes.find((/** @type {any} */ { id }) => id === theme.id)
  const outdated = installed !== undefined && installed.discussionThemeHash !== theme.discussionThemeHash
  return {
    id: theme.id,
    title: entry.title,
    author: entry.author,
    description: entry.description,
    url: entry.url,
    screenshots: entry.screenshots,
    state: outdated ? 'update' : store.getters.getBaseTheme === customThemeValue(theme.id) ? 'applied' : installed ? 'installed' : 'new',
  }
}

export const settingAppearanceSlices = {
  'settings.themes': () => ({
    mode: themeMode(),
    isDynamic: store.getters.getBaseTheme === 'dynamic',
    light: themeOfSide('light'),
    dark: themeOfSide('dark'),
    customThemes: store.getters.getCustomThemes.map((/** @type {any} */ { id, name, isDark }) => ({ id, value: customThemeValue(id), name, isDark })),
  }),
  /** @param {{ ids: string[] }} input */
  'settings.sharedThemes': ({ ids }) => ids.filter(id => sharedThemes.has(id)).map(id => describeShared(sharedThemes.get(id))),
}

export const settingAppearanceApi = {
  /** Keeps the theme of the side that shows for when the system follows again. @param {{ mode: 'system' | 'light' | 'dark' }} input */
  'settings.selectThemeMode': async ({ mode }) => {
    const current = themeMode()
    if (mode === current) return
    const shown = store.getters.getBaseTheme
    const theme = mode === 'system' ? 'system' : themeOfSide(mode)
    await Promise.all([
      current === 'light' && store.getters.getSystemLightTheme !== shown && saveSetting('systemLightTheme', shown),
      current === 'dark' && store.getters.getSystemDarkTheme !== shown && saveSetting('systemDarkTheme', shown),
      saveSetting('baseTheme', theme),
    ])
  },
  /** @param {{ side: 'light' | 'dark', theme: string }} input */
  'settings.selectTheme': async ({ side, theme }) => {
    if (theme === 'dynamic') {
      await saveSetting('baseTheme', theme)
      return
    }
    const followsSystem = themeMode() === 'system'
    await Promise.all([
      saveSetting(side === 'light' ? 'systemLightTheme' : 'systemDarkTheme', theme),
      saveSetting('baseTheme', followsSystem ? 'system' : theme),
    ])
  },
  /** The colors that each accent of the Material themes makes, which its swatch shows, clockwise from the top. */
  'settings.materialSwatches': () => {
    registerMaterialTheme({ materialColorScheme, materialSeedPalette })
    const swatch = (/** @type {any} */ palette) => {
      const scheme = materialColorScheme(palette, false)
      return {
        quarters: [scheme.primaryContainer, scheme.tertiaryContainer, scheme.primary, scheme.secondaryContainer],
        primary: scheme.primary,
        onPrimary: scheme.onPrimary,
      }
    }
    return {
      ...(androidDynamicColors.value.supported && { [MATERIAL_SYSTEM_SEED]: swatch(getMaterialPalette(MATERIAL_SYSTEM_SEED)) }),
      ...Object.fromEntries(MATERIAL_SEED_PRESETS.map(({ color }) => [color, swatch(materialSeedPalette(color))])),
    }
  },
  'settings.themeEditor': () => ({
    colors: CUSTOM_THEME_COLORS.map(([key, property, label]) => {
      // Colors that only old versions used stay in files, but are not offered.
      const editable = CUSTOM_THEME_EDITABLE_COLORS.some(([offered]) => offered === key)
      return {
        key,
        token: property.slice(2),
        // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -- every offered color has a message, which is its English name
        label: editable ? t(`Settings.Theme Settings.Custom Theme.Colors.${label}`) : label,
        editable,
        blurs: CUSTOM_THEME_BLURS.some(([blurred]) => blurred === key),
      }
    }),
    mainColorKeys: MAIN_COLOR_KEYS,
    secondaryColorKeys: SECONDARY_COLOR_KEYS,
    // The first one is the system's choice, which no theme can start from.
    baseThemes: BUILTIN_BASE_THEME_VALUES.slice(1).map((value, index) => ({
      value,
      // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -- every theme has a name
      label: t(`Settings.Theme Settings.Base Theme.${BUILTIN_BASE_THEME_TRANSLATION_KEYS[index + 1]}`),
      isDark: getThemeClassification(value) !== 'light',
      accents: accentsOf(value),
    })),
  }),
  /**
   * A saved theme to edit, or a new one that starts from the theme that shows.
   * `needsColors` tells that its colors are still those of the default.
   * @param {{ id?: string, systemIsDark: boolean }} input
   */
  'settings.themeDraft': async ({ id, systemIsDark }) => {
    const themes = await loadCustomThemes()
    store.commit('setCustomThemes', themes)
    const saved = id === undefined ? undefined : themes.find((/** @type {any} */ theme) => theme.id === id)
    if (saved) return { theme: toEditableCustomTheme(saved), saved: true, needsColors: false }
    const base = store.getters.getBaseTheme
    const shown = base === 'system' ? (systemIsDark ? store.getters.getSystemDarkTheme : store.getters.getSystemLightTheme) : base
    const template = themes.find((/** @type {any} */ theme) => theme.id === customThemeIdFromValue(shown))
    const theme = { ...cloneDefaultCustomTheme(), id: crypto.randomUUID() }
    if (template) {
      return { theme: toEditableCustomTheme({ ...template, id: theme.id, name: theme.name }), saved: false, needsColors: false }
    }
    return {
      theme: normalizeCustomTheme({
        ...theme,
        basedOn: BUILTIN_BASE_THEME_VALUES.slice(1).includes(shown) ? shown : 'dark',
        mainColor: store.getters.getMainColor,
        secondaryColor: store.getters.getSecColor,
      }),
      saved: false,
      needsColors: true,
    }
  },
  /** Saves a theme and shows it, unless the system's choice already does. @param {{ theme: any, systemIsDark: boolean }} input */
  'settings.saveCustomTheme': async ({ theme: draft, systemIsDark }) => {
    try {
      const scope = settingsScope()
      const theme = normalizeCustomTheme(draft)
      const value = customThemeValue(theme.id)
      const known = store.getters.getCustomThemes.some((/** @type {any} */ { id }) => id === theme.id)
      const followed = systemIsDark ? store.getters.getSystemDarkTheme : store.getters.getSystemLightTheme
      const alreadyShows = known && store.getters.getBaseTheme === 'system' && followed === value
      await store.dispatch('updateCustomThemes', () => saveCustomTheme(theme))
      // Another profile can be active by now, which keeps its theme.
      if (!alreadyShows && scope === settingsScope()) await saveSetting('baseTheme', value)
      toastDone(t('Settings.Theme Settings.Custom Theme.Theme Saved'))
      return true
    } catch (error) {
      toastFailure(t('Settings.Theme Settings.Custom Theme.Unable to Save'), error)
      return false
    }
  },
  /** @param {{ id: string }} input */
  'settings.deleteCustomTheme': async ({ id }) => {
    try {
      await store.dispatch('updateCustomThemes', () => deleteCustomTheme(id))
      toastDone(t('Settings.Theme Settings.Custom Theme.Theme Deleted'), 'trash')
      return true
    } catch (error) {
      toastFailure(t('Settings.Theme Settings.Custom Theme.Unable to Delete'), error)
      return false
    }
  },
  /** Reads a theme from a picked file or from text of the clipboard, as a new one. @param {{ uri?: string, text?: string }} input */
  'settings.importCustomTheme': async ({ uri, text }) => {
    try {
      const content = uri === undefined ? text ?? '' : await (await readPickedFile(uri)).text()
      const theme = { ...toEditableCustomTheme(JSON.parse(content)), id: crypto.randomUUID() }
      toastDone(t('Settings.Theme Settings.Custom Theme.Theme Imported'))
      return theme
    } catch (error) {
      toastFailure(uri === undefined
        ? t('Settings.Theme Settings.Custom Theme.Invalid Clipboard Theme')
        : t('Settings.Theme Settings.Custom Theme.Invalid Theme File'), error)
      return null
    }
  },
  /** @param {{ theme: any }} input */
  'settings.exportCustomTheme': ({ theme: draft }) => {
    const theme = normalizeCustomTheme(draft)
    const name = theme.name.replaceAll(/[^\p{L}\p{N}._-]+/gu, '-').replaceAll(/^-|-$/g, '') || 'custom-theme'
    return offerFile(`${name}.json`, 'application/json', `${JSON.stringify(theme, null, 2)}\n`, t('Settings.Theme Settings.Custom Theme.Theme Exported'))
  },
  /** The address of a new discussion with the theme filled in. @param {{ theme: any }} input */
  'settings.shareCustomTheme': ({ theme: draft }) => {
    const theme = normalizeCustomTheme(draft)
    const json = JSON.stringify(theme, null, 2)
    const fence = '`'.repeat(Math.max(2, ...Array.from(json.matchAll(/`+/g), match => match[0].length)) + 1)
    const url = new URL(SHARE_ADDRESS)
    url.searchParams.set('category', 'themes')
    url.searchParams.set('title', theme.name)
    url.searchParams.set('body', [
      '## Description', '',
      `<!-- ${t('Settings.Theme Settings.Custom Theme.Share Description Prompt')} -->`,
      `<!-- ${t('Settings.Theme Settings.Custom Theme.Share Restrictions Prompt')} -->`, '',
      '## Screenshots', '',
      '<!-- theme-screenshots:start -->',
      `<!-- ${t('Settings.Theme Settings.Custom Theme.Share Screenshots Prompt')} -->`,
      '<!-- theme-screenshots:end -->', '',
      '<details>', '<summary>Theme JSON</summary>', '',
      `${fence}json`, json, fence, '',
      '</details>',
    ].join('\n'))
    return url.toString()
  },
  /** A page of the themes that others shared on GitHub. @param {{ page: number }} input @param {{ signal: AbortSignal }} context */
  'settings.loadSharedThemes': async ({ page }, { signal }) => {
    const { themes, hasMore } = await loadThemeFeed(page, AbortSignal.any([signal, AbortSignal.timeout(FEED_TIMEOUT_MS)]))
    for (const entry of themes) sharedThemes.set(entry.theme.id, entry)
    return { ids: themes.map((/** @type {any} */ { theme }) => theme.id), hasMore }
  },
  /** @param {{ id: string }} input */
  'settings.installSharedTheme': async ({ id }) => {
    const entry = sharedThemes.get(id)
    if (!entry) return
    const scope = settingsScope()
    try {
      if (['new', 'update'].includes(describeShared(entry).state)) await store.dispatch('updateCustomThemes', () => saveCustomTheme(entry.theme))
      if (scope === settingsScope()) await saveSetting('baseTheme', customThemeValue(id))
      toastDone(t('Settings.Theme Settings.Custom Theme.Theme Saved'))
    } catch (error) {
      console.error('Failed to install a shared theme', error)
      toastError(t('Settings.Theme Settings.Custom Theme.Unable to Save'))
    }
  },
}
