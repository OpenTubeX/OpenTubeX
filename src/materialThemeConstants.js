export const DEFAULT_MATERIAL_SEED_COLOR = '#6750a4'
export const MATERIAL_THEME_VALUES = ['dynamic', 'materialLight', 'materialDark', 'materialBlack']
/** Seed value that makes the fixed Material variants follow the system palette. */
export const MATERIAL_SYSTEM_SEED = 'system'

export function normalizeSystemAccentColor(value) {
  if (typeof value !== 'string') return null
  const hex = value.replace(/^#/, '')
  if (!/^(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(hex) || hex.slice(6).toLowerCase() === '00') return null
  return `#${hex.slice(0, 6).toLowerCase()}`
}

export function normalizeMaterialSeedHex(value) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
    ? value.toLowerCase()
    : DEFAULT_MATERIAL_SEED_COLOR
}

export function normalizeMaterialSeedColor(value) {
  return value === MATERIAL_SYSTEM_SEED ? value : normalizeMaterialSeedHex(value)
}

export function materialThemeMode(theme, systemDark) {
  return theme === 'materialBlack'
    ? 'black'
    : theme === 'materialLight'
      ? 'light'
      : theme === 'materialDark' || systemDark ? 'dark' : 'light'
}

export const MATERIAL_COLOR_ROLES = [
  'primary', 'onPrimary', 'primaryContainer', 'onPrimaryContainer',
  'secondary', 'onSecondary', 'secondaryContainer', 'onSecondaryContainer',
  'tertiary', 'onTertiary', 'tertiaryContainer', 'onTertiaryContainer',
  'surface', 'surfaceContainerLowest', 'surfaceContainerLow', 'surfaceContainer',
  'surfaceContainerHigh', 'surfaceContainerHighest', 'onSurface', 'onSurfaceVariant',
  'outline', 'outlineVariant', 'error', 'onError', 'errorContainer', 'onErrorContainer',
]

export function materialColorProperty(role) {
  return '--md-sys-color-' + role.replaceAll(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)
}

function parseHexColor(hex) {
  return Number.parseInt(hex.replace(/^#/, ''), 16)
}

function formatHexColor(r, g, b) {
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`
}

/** Material state layers use the matching on-color at 8% / 12% opacity. */
export function materialStateColor(base, onColor, opacity) {
  const first = parseHexColor(base)
  const second = parseHexColor(onColor)
  const blend = shift => Math.round(((first >> shift) & 255) * (1 - opacity) + ((second >> shift) & 255) * opacity)
  return formatHexColor(blend(16), blend(8), blend(0))
}

export const MATERIAL_SEED_PRESETS = [
  { name: 'Purple', color: DEFAULT_MATERIAL_SEED_COLOR },
  { name: 'Blue', color: '#4285f4' },
  { name: 'Teal', color: '#006a6a' },
  { name: 'Green', color: '#386a20' },
  { name: 'Amber', color: '#ecaa2e' },
  { name: 'Pink', color: '#ba416d' },
  { name: 'Red', color: '#b3261e' },
  { name: 'Indigo', color: '#3f51b5' },
]
