import { DynamicScheme, Hct, SchemeTonalSpot, TonalPalette, argbFromHex, hexFromArgb } from '@material/material-color-utilities'
import {
  DEFAULT_MATERIAL_SEED_COLOR,
  MATERIAL_COLOR_ROLES,
  MATERIAL_SEED_PRESETS,
  MATERIAL_SYSTEM_SEED,
  MATERIAL_THEME_VALUES,
  materialColorProperty,
  materialStateColor,
  materialThemeMode,
  normalizeMaterialSeedColor,
  normalizeMaterialSeedHex,
  normalizeSystemAccentColor,
} from './materialThemeConstants.js'

export {
  DEFAULT_MATERIAL_SEED_COLOR,
  MATERIAL_COLOR_ROLES,
  MATERIAL_SEED_PRESETS,
  MATERIAL_SYSTEM_SEED,
  MATERIAL_THEME_VALUES,
  materialColorProperty,
  materialStateColor,
  materialThemeMode,
  normalizeMaterialSeedColor,
  normalizeSystemAccentColor,
}

/** Android resource shade numbers run in the opposite direction to HCT tones. */
export function materialSeedPalette(seed) {
  const scheme = new SchemeTonalSpot(Hct.fromInt(argbFromHex(normalizeMaterialSeedHex(seed))), false, 0)
  return Object.fromEntries([
    ['accent1', scheme.primaryPalette], ['accent2', scheme.secondaryPalette], ['accent3', scheme.tertiaryPalette],
    ['neutral1', scheme.neutralPalette], ['neutral2', scheme.neutralVariantPalette],
  ].map(([family, palette]) => [family, Object.fromEntries(
    [0, 10, 50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000]
      .map(shade => [shade, hexFromArgb(palette.tone(100 - shade / 10))])
  )]))
}

/** Black surfaces step up from pure black, matching the regular Black theme's elevation. */
const BLACK_SURFACE_TONES = {
  surface: 0,
  surfaceContainerLowest: 0,
  surfaceContainerLow: 4,
  surfaceContainer: 8,
  surfaceContainerHigh: 12,
  surfaceContainerHighest: 16,
}

/**
 * Preserve Android's wallpaper palettes while resolving Material 3 roles.
 * Black keeps the accent palettes but caps neutral chroma, so expressive
 * wallpaper palettes cannot tint surfaces, text, and outlines.
 */
export function materialColorScheme(palette, dark, black = false) {
  const tonal = (family, maxChroma = Infinity) => {
    const hct = Hct.fromInt(argbFromHex(palette[family][500]))
    return hct.chroma > maxChroma ? TonalPalette.fromHueAndChroma(hct.hue, maxChroma) : TonalPalette.fromHct(hct)
  }
  const template = new SchemeTonalSpot(Hct.fromInt(argbFromHex(palette.accent1[500])), dark || black, 0)
  const scheme = new DynamicScheme({
    ...template,
    primaryPalette: tonal('accent1'),
    secondaryPalette: tonal('accent2'),
    tertiaryPalette: tonal('accent3'),
    neutralPalette: tonal('neutral1', black ? 4 : Infinity),
    neutralVariantPalette: tonal('neutral2', black ? 8 : Infinity),
  })
  const roles = Object.fromEntries(MATERIAL_COLOR_ROLES.map(role => [role, hexFromArgb(scheme[role])]))
  if (black) {
    for (const [role, tone] of Object.entries(BLACK_SURFACE_TONES)) {
      roles[role] = hexFromArgb(scheme.neutralPalette.tone(tone))
    }
  }
  return roles
}
