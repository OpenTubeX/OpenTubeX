export const TAB_COLOR_ACCENTS = Object.freeze({
  red: '#d84f4f',
  orange: '#d9822b',
  yellow: '#c7a72e',
  green: '#3e9b62',
  blue: '#3f7fd6',
  purple: '#8b64d8',
  pink: '#d65b96'
})

/**
 * @param {string | null | undefined} color
 * @returns {string | null}
 */
export function getTabAccentColor(color) {
  return TAB_COLOR_ACCENTS[color] ?? null
}

/**
 * Black or white, whichever reads on the accent, by the same brightness
 * threshold as the themes' `--fill-text-channel`.
 * @param {string | null | undefined} color
 * @returns {string | null}
 */
export function getTabAccentTextColor(color) {
  const accent = TAB_COLOR_ACCENTS[color]
  if (!accent) return null
  const [r, g, b] = [1, 3, 5].map(index => Number.parseInt(accent.slice(index, index + 2), 16))
  return r * 0.299 + g * 0.587 + b * 0.114 > 127.5 ? '#000' : '#fff'
}
