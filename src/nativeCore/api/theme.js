// @ts-check
// Themes for the native interface. Their colors are written in CSS (themes.css),
// most of them derived from others with color functions that only a browser
// evaluates, so this puts a theme on the core's page and reads what it gives.
// The page is never drawn, so nothing else depends on what its body looks like.
import '../../renderer/helpers/oklchLightnessScale.js'
import { ref, watch } from 'vue'
import { getThemeClassification, hasFixedThemeColors } from '../../appearanceSettings.js'
import { BUILTIN_BASE_THEME_TRANSLATION_KEYS, BUILTIN_BASE_THEME_VALUES } from '../../constants.js'
import { cssColorToHex, customThemeValue, normalizeCustomTheme } from '../../customTheme.js'
import { MATERIAL_SEED_PRESETS, MATERIAL_THEME_VALUES } from '../../materialThemeConstants.js'
import { colorPalettes } from '../../renderer/helpers/colors.js'
import { getThemeAppearance, loadCustomThemes } from '../../renderer/helpers/customTheme.js'
import { isWithinDailyWindow, minuteOfDay, parseTimeOfDay } from '../../renderer/helpers/digitalWellbeing.js'
import { androidDynamicColors, ensureMaterialThemeLoaded, isMaterialThemeLoaded } from '../../renderer/helpers/dynamicColors.js'
import { refreshRelativeColors } from '../../renderer/helpers/relativeColorPolyfill.js'
import { repairAppearanceSettings } from '../../renderer/helpers/repairAppearanceSettings.js'
import store from '../../renderer/store/index'
// @ts-expect-error -- the build gives the text, see _scripts/rspack/nativeCore.config.js
import themeStyles from '../../renderer/themes.css'
import { SIGNAL_ACCENT_PRESETS, SIGNAL_THEME_VALUES } from '../../signalTheme.js'
import { defineSlices } from '../slices.js'
// @ts-expect-error -- as above
import controlStyles from '../themeControls.css'

/**
 * What names a theme: a value of the base theme setting other than `system`,
 * and the color settings that some themes use.
 * @typedef {object} ThemeRequest
 * @property {string} baseTheme
 * @property {boolean} dark the system's color scheme, which `dynamic` follows
 * @property {string} mainColor
 * @property {string} secColor
 * @property {string} materialSeedColor
 * @property {string} signalAccentColor
 * @property {any} [customTheme] the colors of a custom theme, also of one that is not saved yet
 */

/**
 * @typedef {object} ResolvedTheme
 * @property {boolean} dark
 * @property {boolean} glow whether the page and its cards show the Tally themes' background field
 * @property {Record<string, string>} colors tokens without their leading dashes, as #rrggbb or #rrggbbaa
 * @property {Record<string, string>} controlFill those that differ on filled controls
 * @property {Record<string, string>} dock those that differ in panels over a fullscreen video
 * @property {Record<string, number>} blurs how much translucent surfaces blur what is behind them, in CSS pixels
 * @property {Record<string, number>} dockBlurs the same in panels over a fullscreen video
 */

const PROPERTY = /(?<![\w-])--[a-z][\w-]*(?=\s*:)/g
/** Tokens that are no color, or only parts of one. */
const NO_COLOR = /^--(?:$|app-|bg-glows$|(?:card-)?bg-image|fill-text|fixed-background|focus-border|fullscreen-dock-card-bg-image|font-|form-|horizontal-|input-container|lightningcss-|logo-(?:icon|text)|modal-|motion-|native-|oklch-|safe-|scrollbar-(?:thumb|track)-width|shape-|switch-(?:track-(?:width|height)|thumb-(?:inset)|touch-height|unchecked)|tint-lightness|ui-)|-blur$|-rgb$/
/** Read on elements inside of the body, whose rules then replace some tokens. */
const CONTROL_FILL_TOKENS = [
  '--primary-color', '--primary-color-hover', '--primary-color-active', '--text-with-main-color',
  '--accent-color', '--accent-color-hover', '--accent-color-active', '--accent-color-light', '--text-with-accent-color',
]
/** The blurs of custom themes whose surfaces lie over more than a plain color. */
const BLUR_TOKENS = ['--card-bg-blur', '--search-bar-blur', '--thumbnail-badge-blur']
const MAX_CACHED_THEMES = 16

/** @type {{ tokens: string[], body: HTMLElement[], controlFill: HTMLElement[], dock: HTMLElement[] } | null} */
let probes = null
/** @type {Map<string, ResolvedTheme>} */
const resolved = new Map()

function createProbes() {
  const style = document.createElement('style')
  style.textContent = `${themeStyles}\n${controlStyles}`
  document.head.append(style)
  const names = new Set(style.textContent.match(PROPERTY))
  const tokens = [...names].filter(name => !NO_COLOR.test(name) && !name.startsWith('--fullscreen-dock-'))

  /**
   * @param {string} className
   * @param {string[]} read
   */
  const scope = (className, read) => {
    const element = document.createElement('div')
    element.className = className
    // Only the body and marked elements get the older WebViews' replacement of relative colors.
    element.dataset.relativeColors = read.join(' ')
    const elements = read.map(name => {
      const probe = document.createElement('i')
      // Mixing a color with itself writes any notation as sRGB, which cssColorToHex() reads.
      probe.style.backgroundColor = `color-mix(in srgb, var(${name}), var(${name}))`
      element.append(probe)
      return probe
    })
    document.body.append(element)
    return elements
  }
  return {
    tokens,
    body: scope('', tokens),
    controlFill: scope('pure-checkbox', CONTROL_FILL_TOKENS),
    dock: scope('fullscreenDockTheme', [...tokens, '--fullscreen-dock-bg']),
  }
}

/**
 * @param {HTMLElement[]} elements
 * @param {string[]} names
 * @param {Record<string, string>} [base] leaves out what this already has
 */
function readColors(elements, names, base) {
  /** @type {Record<string, string>} */
  const colors = {}
  const declared = getComputedStyle(/** @type {Element} */ (elements[0].parentElement))
  names.forEach((name, index) => {
    // Themes leave some tokens out, which the interface replaces with others.
    if (declared.getPropertyValue(name).trim() === '') return
    const color = cssColorToHex(getComputedStyle(elements[index]).backgroundColor)
    const token = name.slice(2)
    if (color !== null && color !== base?.[token]) colors[token] = color
  })
  return colors
}

/** @param {CSSStyleDeclaration} style */
function readBlurs(style) {
  return Object.fromEntries(BLUR_TOKENS.flatMap(name => {
    const [, pixels] = style.getPropertyValue(name).match(/^\s*blur\((\d+)px\)/) ?? []
    return pixels ? [[name.slice(2), Number(pixels)]] : []
  }))
}

/**
 * @param {ThemeRequest} request
 * @returns {ResolvedTheme}
 */
function resolveTheme({ baseTheme, dark, mainColor, secColor, materialSeedColor, signalAccentColor, customTheme = null }) {
  const { classes, customTheme: customMode, style } = getThemeAppearance(
    baseTheme, mainColor, secColor, customTheme, materialSeedColor, signalAccentColor, dark
  )
  const key = JSON.stringify([classes, customMode, style])
  const known = resolved.get(key)
  if (known) return known

  probes ??= createProbes()
  const { body } = document
  body.className = classes.join(' ')
  if (customMode) body.dataset.customTheme = customMode
  else delete body.dataset.customTheme
  body.removeAttribute('style')
  for (const [property, value] of Object.entries(style)) body.style.setProperty(property, value)
  refreshRelativeColors()

  const computed = getComputedStyle(body)
  const colors = readColors(probes.body, probes.tokens)
  const theme = {
    dark: computed.getPropertyValue('--native-color-scheme').trim() === 'dark',
    glow: computed.getPropertyValue('--fixed-background-display').trim() === 'block',
    colors,
    controlFill: readColors(probes.controlFill, CONTROL_FILL_TOKENS, colors),
    dock: readColors(probes.dock, [...probes.tokens, '--fullscreen-dock-bg'], colors),
    blurs: readBlurs(computed),
    dockBlurs: readBlurs(getComputedStyle(/** @type {Element} */ (probes.dock[0].parentElement))),
  }
  resolved.set(key, theme)
  if (resolved.size > MAX_CACHED_THEMES) resolved.delete(/** @type {string} */ (resolved.keys().next().value))
  return theme
}

/** @param {string} theme */
function findCustomTheme(theme) {
  const customThemes = store.getters.getCustomThemes
  return customThemes.find(({ id }) => customThemeValue(id) === theme) ??
    (theme === 'custom' ? customThemes[0] : null) ?? null
}

/**
 * The theme settings, with what the caller replaces, such as a color being picked.
 * @param {Partial<ThemeRequest>} changes
 * @returns {ThemeRequest}
 */
function themeRequest(changes) {
  const { getters } = store
  const dark = changes.dark === true
  const base = changes.baseTheme ?? getters.getBaseTheme
  const baseTheme = base === 'system' ? (dark ? getters.getSystemDarkTheme : getters.getSystemLightTheme) : base
  return {
    mainColor: getters.getMainColor,
    secColor: getters.getSecColor,
    materialSeedColor: getters.getMaterialSeedColor,
    signalAccentColor: getters.getSignalAccentColor,
    customTheme: findCustomTheme(baseTheme),
    ...changes,
    baseTheme,
    dark,
  }
}

/** @param {string} theme */
const isMaterial = theme => MATERIAL_THEME_VALUES.includes(theme)

let repairsSettings = false

/**
 * Replaces theme settings that name deleted custom themes and unknown colors,
 * like src/renderer/composables/useAppTheme.js.
 */
async function repairThemeSettings() {
  if (repairsSettings) return
  repairsSettings = true
  try {
    // Themes that cannot be read are not deleted ones, so nothing is repaired then.
    await loadCustomThemes()
    const { getters } = store
    if (getters.getBaseTheme === 'custom' && getters.getCustomThemes.length > 0) {
      await store.dispatch('repairShownSetting', { settingId: 'baseTheme', value: customThemeValue(getters.getCustomThemes[0].id) })
    }
    await repairAppearanceSettings(store, getters.getCustomThemes)
    watch(() => [
      store.state.settings.profileSettingsState.applied,
      getters.getBaseTheme,
      getters.getSystemLightTheme,
      getters.getSystemDarkTheme,
      getters.getMainColor,
      getters.getSecColor,
    ], () => {
      repairAppearanceSettings(store, getters.getCustomThemes, true).catch(error => console.error(error))
    })
  } catch (error) {
    console.error('Failed to repair the theme settings', error)
  }
}

/** @param {{ supported: boolean, palette?: object } | undefined} wallpaper */
function setWallpaper(wallpaper) {
  if (wallpaper && JSON.stringify(wallpaper) !== JSON.stringify(androidDynamicColors.value)) {
    androidDynamicColors.value = wallpaper
  }
}

const CLOCK_INTERVAL_MS = 15_000
const minute = ref(0)

/**
 * Follows the clock while bedtime matters. The slice only sees full minutes.
 * @returns {() => void} stops it
 */
function followClock() {
  // Sync, so that the slice is never read with an old time.
  return watch(() => store.getters.getGrayscaleMode === 'bedtime', (isBedtime, _previous, onCleanup) => {
    if (!isBedtime) return
    const tick = () => { minute.value = minuteOfDay(new Date()) }
    tick()
    const timer = setInterval(tick, CLOCK_INTERVAL_MS)
    onCleanup(() => clearInterval(timer))
  }, { immediate: true, flush: 'sync' })
}

function isGrayscaleActive() {
  const { getters } = store
  switch (getters.getGrayscaleMode) {
    case 'always': return true
    case 'bedtime': return isWithinDailyWindow(minute.value, parseTimeOfDay(getters.getBedtimeStart), parseTimeOfDay(getters.getBedtimeEnd))
    // Whatever tracks the watch time keeps this status.
    case 'limit': return getters.getWellbeing.status.watch === 'reached'
    default: return false
  }
}

defineSlices({
  /**
   * What the grayscale setting drains of color right now: `off`, `app`,
   * `content` (pictures and videos), or `notDownloaded` (those that are not downloaded).
   */
  'theme.grayscale': {
    open: () => ({ read: () => isGrayscaleActive() ? store.getters.getGrayscaleScope : 'off', close: followClock() }),
  },

  /**
   * The theme that the settings choose, for both color schemes of the system.
   * `dark` is null while they show the same theme. The value itself is null
   * until the code for the Material themes has loaded.
   * @param {{ wallpaper?: { supported: boolean, palette?: object } }} input
   */
  theme: ({ wallpaper }) => {
    setWallpaper(wallpaper)
    repairThemeSettings()
    const base = store.getters.getBaseTheme
    const followsSystem = base === 'system' || base === 'dynamic'
    const light = themeRequest({ dark: false })
    const dark = themeRequest({ dark: true })
    if ((isMaterial(light.baseTheme) || isMaterial(dark.baseTheme)) && !isMaterialThemeLoaded()) {
      ensureMaterialThemeLoaded()?.catch(error => console.error('Failed to load the Material themes', error))
      return null
    }
    return { followsSystem, light: resolveTheme(light), dark: followsSystem ? resolveTheme(dark) : null }
  },
})

const COLOR_KEY = 'Settings.Theme Settings.Main Color Theme'
const THEME_KEY = 'Settings.Theme Settings.Base Theme'
/** Palettes that are not named after a theme. */
const OWN_PALETTE_NAMES = ['Standard', 'EverforestDark', 'EverforestLight', 'Solarized']

/** @param {string} name such as `CatppuccinMochaSky` */
const words = name => name.replaceAll(/([a-z])([A-Z])/g, '$1 $2')

/** The fills of the selectable colors, which are the same in every theme. */
function readMainColors() {
  probes ??= createProbes()
  const element = document.createElement('div')
  const probe = document.createElement('i')
  element.dataset.relativeColors = '--text-with-main-color'
  element.append(probe)
  document.body.append(element)
  /** @param {string} token */
  const read = token => {
    probe.style.backgroundColor = `color-mix(in srgb, var(${token}), var(${token}))`
    return cssColorToHex(getComputedStyle(probe).backgroundColor)
  }
  const palettes = colorPalettes.map(palette => ({
    name: palette.name,
    labelKey: OWN_PALETTE_NAMES.includes(palette.name)
      ? `Settings.SponsorBlock Settings.Color Palettes.${words(palette.name)}`
      : `${THEME_KEY}.${words(palette.name)}`,
    colors: palette.colors.map(({ name, value }) => {
      element.className = `main${name}`
      refreshRelativeColors()
      return {
        name,
        labelKey: `${COLOR_KEY}.${words(name)}`,
        swatch: value.toLowerCase(),
        fill: read('--primary-color'),
        onFill: read('--text-with-main-color'),
      }
    }),
  }))
  element.remove()
  return palettes
}

/**
 * The color settings a theme takes its accents from.
 * @param {string} theme
 */
function colorSettingsOf(theme) {
  if (isMaterial(theme)) return 'materialSeedColor'
  if (SIGNAL_THEME_VALUES.includes(theme)) return 'signalAccentColor'
  return theme === 'system' || hasFixedThemeColors(theme) ? null : 'mainColor'
}

export const themeApi = {
  /**
   * The colors of any theme, such as for its preview. What the input leaves out comes from the settings.
   * @param {Partial<ThemeRequest>} input
   * @returns {Promise<ResolvedTheme>}
   */
  'theme.resolve': async input => {
    const custom = input.customTheme ? { baseTheme: 'custom', customTheme: normalizeCustomTheme(input.customTheme) } : {}
    const request = themeRequest({ ...input, ...custom })
    if (isMaterial(request.baseTheme)) await ensureMaterialThemeLoaded()
    return resolveTheme(request)
  },
  /** What the theme settings offer, in the order of their lists. Names are message keys, except those of custom themes. */
  'theme.options': () => ({
    themes: [
      ...BUILTIN_BASE_THEME_VALUES.map((id, index) => ({
        id,
        labelKey: `${THEME_KEY}.${BUILTIN_BASE_THEME_TRANSLATION_KEYS[index]}`,
        // System default and the wallpaper's colors are both.
        scheme: getThemeClassification(id),
        accents: colorSettingsOf(id),
      })),
      ...store.getters.getCustomThemes.map(({ id, name, isDark }) => (
        { id: customThemeValue(id), name, scheme: isDark ? 'dark' : 'light', accents: null }
      )),
    ],
    accents: SIGNAL_ACCENT_PRESETS.map(({ name, color }) => ({ labelKey: `${COLOR_KEY}.${name}`, color })),
    seeds: MATERIAL_SEED_PRESETS.map(({ name, color }) => ({ labelKey: `${COLOR_KEY}.${name}`, color })),
    supportsWallpaper: androidDynamicColors.value.supported,
  }),
  /** The selectable main and secondary colors, which profiles, segments and Super Chats use too. */
  'theme.colors': readMainColors,
}
