import { ref, shallowRef } from 'vue'
import { registerPlugin } from '@capacitor/core'
import { MATERIAL_COLOR_ROLES, MATERIAL_SYSTEM_SEED, materialColorProperty, materialStateColor, normalizeSystemAccentColor } from '../../materialThemeConstants.js'
import { CUSTOM_THEME_COLORS, hexColorToRgbComponents } from '../../customTheme.js'

// A ref, so previews computed before the module loaded update once it did
/** @type {import('vue').ShallowRef<{ materialColorScheme: typeof import('../../materialTheme.js').materialColorScheme, materialSeedPalette: typeof import('../../materialTheme.js').materialSeedPalette } | null>} */
const materialThemeModule = shallowRef(null)
let materialThemeLoadPromise = null

/**
 * Loads `@material/material-color-utilities` on demand so non-Material themes
 * do not parse and evaluate it during startup.
 */
export function ensureMaterialThemeLoaded() {
  if (materialThemeModule.value !== null) return Promise.resolve(materialThemeModule.value)
  materialThemeLoadPromise ??= import('../../materialTheme.js').then(mod => {
    materialThemeModule.value = mod
    return mod
  }, error => {
    // A later call loads it again, for example once the connection is back
    materialThemeLoadPromise = null
    throw error
  })
  return materialThemeLoadPromise
}

export function registerMaterialTheme(mod) {
  materialThemeModule.value = mod
}

export function isMaterialThemeLoaded() {
  return materialThemeModule.value !== null
}

const AndroidDynamicColors = process.env.IS_CAPACITOR && !process.env.IS_IOS ? registerPlugin('AndroidDynamicColors') : null

export function getAndroidDynamicColors() {
  return AndroidDynamicColors?.getColors() ?? Promise.resolve({ supported: false })
}

export function onAndroidDynamicColorsChanged(listener) {
  return AndroidDynamicColors?.addListener('dynamicColorsChanged', listener)
}

export const androidDynamicColors = ref({ supported: false })
export let androidDynamicColorsReady = Promise.resolve()
export const desktopSystemAccentColor = ref(normalizeSystemAccentColor(
  typeof window === 'undefined' ? null : window.ftElectron?.startupAppearance.systemAccentColor
))

export function initializeAndroidDynamicColors(request = getAndroidDynamicColors()) {
  let timeout
  const ready = (async () => {
    try {
      // Theme availability must not prevent the application from mounting.
      androidDynamicColors.value = await Promise.race([
        request,
        new Promise(resolve => { timeout = setTimeout(() => resolve({ supported: false }), 1500) }),
      ])
    } finally {
      clearTimeout(timeout)
    }
  })()
  androidDynamicColorsReady = ready.catch(() => {})
  return ready
}

/** The wallpaper's primary accent on Android, otherwise the desktop accent color, if any. */
export function getSystemAccentColor() {
  return androidDynamicColors.value.supported
    ? androidDynamicColors.value.palette.accent1[500]
    : desktopSystemAccentColor.value
}

/** Dynamic colors, or a fixed Material variant seeded with the system palette, follows the system. */
export function getMaterialPalette(seed, theme) {
  if (theme !== 'dynamic' && seed !== MATERIAL_SYSTEM_SEED) {
    return materialThemeModule.value?.materialSeedPalette(seed) ?? null
  }
  return androidDynamicColors.value.supported
    ? androidDynamicColors.value.palette
    : materialThemeModule.value?.materialSeedPalette(desktopSystemAccentColor.value ?? seed) ?? null
}

/** Map Android's tonal palette to the existing theme roles. */
export function dynamicThemeColors(palette, dark, black = false) {
  if (!palette || !materialThemeModule.value) return {}
  const roles = materialThemeModule.value.materialColorScheme(palette, dark, black)
  const hover = (base, onColor) => materialStateColor(base, onColor, 0.08)
  const pressed = (base, onColor) => materialStateColor(base, onColor, 0.12)
  // Preserve Android distributions that offer pure-black system surfaces.
  const surface = dark && palette.neutral1[900] === '#000000' ? '#000000' : roles.surface
  const neutralHover = hover(roles.surfaceContainerLow, roles.onSurface)
  const colors = {
    primaryText: roles.onSurface,
    secondaryText: roles.onSurfaceVariant,
    tertiaryText: roles.onSurfaceVariant,
    title: roles.onSurface,
    background: surface,
    cardBackground: roles.surfaceContainerLow,
    secondaryCardBackground: roles.surfaceContainer,
    sideNav: surface,
    searchBar: roles.surfaceContainerHighest,
    settingsSearchBar: roles.surfaceContainerHighest,
    instanceMenu: roles.surfaceContainerHigh,
    border: roles.outline,
    subtleSurface: roles.surfaceContainerHighest,
    primary: roles.primary,
    primaryHover: hover(roles.primary, roles.onPrimary),
    primaryActive: pressed(roles.primary, roles.onPrimary),
    textWithPrimary: roles.onPrimary,
    accent: roles.secondary,
    accentHover: hover(roles.secondary, roles.onSecondary),
    accentActive: pressed(roles.secondary, roles.onSecondary),
    accentLight: hover(roles.secondary, roles.onSecondary),
    textWithAccent: roles.onSecondary,
    favoriteIcon: roles.tertiary,
    error: roles.error,
    destructive: roles.error,
    destructiveHover: hover(roles.error, roles.onError),
    destructiveActive: pressed(roles.error, roles.onError),
    destructiveText: roles.onError,
    link: roles.primary,
    selectionBackground: roles.primary,
    selectionText: roles.onPrimary,
    logoPrimary: roles.primary,
    logoSecondary: roles.onSurface,
    logoTertiary: roles.primary,
    logoPressed: roles.primary,
    scrollbar: roles.outline,
    scrollbarHover: roles.primary,
    scrollbarActive: roles.primary,
    scrollbarTextHover: roles.onPrimary,
    dropdownHover: roles.secondaryContainer,
    dropdownHoverText: roles.onSurface,
    // Hover is a neutral state layer so it never matches the selected container.
    sideNavHover: neutralHover,
    sideNavHoverText: roles.onSurface,
    sideNavActive: roles.secondaryContainer,
    sideNavActiveText: roles.onSecondaryContainer,
    headerHover: neutralHover,
    headerHoverText: roles.onSurface,
    headerPressed: pressed(roles.secondaryContainer, roles.onSecondaryContainer),
    headerPressedText: roles.onSecondaryContainer,
  }
  return colors
}

/** Inline custom properties that render a dynamic Material theme. */
export function dynamicColorStyles(palette, dark, black = false) {
  if (!palette || !materialThemeModule.value) return {}
  const colors = dynamicThemeColors(palette, dark, black)
  const roles = materialThemeModule.value.materialColorScheme(palette, dark, black)
  const style = Object.fromEntries(MATERIAL_COLOR_ROLES.map(role => [materialColorProperty(role), roles[role]]))
  for (const [key, property] of CUSTOM_THEME_COLORS) {
    if (colors[key]) style[property] = colors[key]
  }
  if (colors.accent) style['--accent-color-rgb'] = hexColorToRgbComponents(colors.accent)
  return style
}
