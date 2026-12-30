import { DynamicScheme, Hct, SchemeTonalSpot, TonalPalette, argbFromHex, hexFromArgb } from '@material/material-color-utilities'
import { MATERIAL_COLOR_ROLES, normalizeMaterialSeedHex } from './materialThemeConstants.js'

/** Android resource shade numbers run in the opposite direction to HCT tones. */
export function materialSeedPalette(seed) {
  const source = Hct.fromInt(argbFromHex(normalizeMaterialSeedHex(seed)))
  const scheme = new SchemeTonalSpot(source, false, 0)
  // Tonal Spot gives every seed of a hue the same chroma, so vivid, muted, and
  // gray seeds would look alike.
  const limitChroma = ({ hue, chroma }) => TonalPalette.fromHueAndChroma(hue, Math.min(chroma, source.chroma))
  const families = Object.fromEntries([
    ['accent1', TonalPalette.fromHct(source)],
    ['accent2', limitChroma(scheme.secondaryPalette)], ['accent3', limitChroma(scheme.tertiaryPalette)],
    ['neutral1', limitChroma(scheme.neutralPalette)], ['neutral2', limitChroma(scheme.neutralVariantPalette)],
  ].map(([family, palette]) => [family, Object.fromEntries(
    [0, 10, 50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000]
      .map(shade => [shade, hexFromArgb(palette.tone(100 - shade / 10))])
  )]))
  return { ...families, seed: hexFromArgb(source.toInt()) }
}

/** The tones of a seed that stay readable as links on every surface, and as fills under their text. */
const SEED_PRIMARY_TONES = { light: [0, 42], dark: [74, 100] }

/** The tones of a seed that stand out from light surfaces and stay readable under container text. */
const SEED_CONTAINER_TONES = [80, 90]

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
  if (palette.seed) {
    // Show the chosen color itself, or its closest readable tone. Material's
    // fixed tones are too light in dark themes for vivid colors to differ.
    const { hue, chroma, tone } = Hct.fromInt(argbFromHex(palette.seed))
    const [darkest, lightest] = SEED_PRIMARY_TONES[dark || black ? 'dark' : 'light']
    roles.primary = hexFromArgb(Hct.from(hue, chroma, Math.min(Math.max(tone, darkest), lightest)).toInt())
    // Light themes darken a pale seed's primary, so its containers show the color instead.
    if (!dark && !black && tone >= SEED_CONTAINER_TONES[0] && tone <= SEED_CONTAINER_TONES[1]) {
      roles.primaryContainer = roles.secondaryContainer = palette.seed
    }
  }
  if (black) {
    for (const [role, tone] of Object.entries(BLACK_SURFACE_TONES)) {
      roles[role] = hexFromArgb(scheme.neutralPalette.tone(tone))
    }
  }
  return roles
}
