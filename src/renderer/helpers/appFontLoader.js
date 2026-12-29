import { DEFAULT_APP_FONT, normalizeAppFont } from './appFont'

const BUNDLED_FONT_LOADERS = {
  'Google Sans Variable': () => import('@fontsource-variable/google-sans'),
  'Figtree Variable': () => import('@fontsource-variable/figtree'),
  'Source Sans 3 Variable': () => import('@fontsource-variable/source-sans-3'),
  'IBM Plex Sans Variable': () => import('@fontsource-variable/ibm-plex-sans'),
  'Inter Variable': () => import('@fontsource-variable/inter'),
  'Manrope Variable': () => import('@fontsource-variable/manrope'),
  'Plus Jakarta Sans Variable': () => import('@fontsource-variable/plus-jakarta-sans'),
}
const loadedFonts = new Set([DEFAULT_APP_FONT])

/**
 * Loads the stylesheet for an optional bundled variable font on demand, keeping
 * unused `@font-face` rules out of the initial CSS bundle.
 * @param {unknown} value
 */
export function ensureAppFontLoaded(value) {
  const font = normalizeAppFont(value)
  if (loadedFonts.has(font) || !Object.hasOwn(BUNDLED_FONT_LOADERS, font)) return
  const load = BUNDLED_FONT_LOADERS[font]
  loadedFonts.add(font)
  load().catch(error => {
    loadedFonts.delete(font)
    console.error(`Failed to load font ${font}:`, error)
  })
}

/** Loads all bundled variable font stylesheets so font picker previews render accurately. */
export function ensureAllBundledAppFontsLoaded() {
  for (const font of Object.keys(BUNDLED_FONT_LOADERS)) {
    ensureAppFontLoaded(font)
  }
}
