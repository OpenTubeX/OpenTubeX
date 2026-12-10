/**
 * Icons for the options of settings selects that the settings pages and the
 * quick settings both offer, by option value.
 */

export const VISIBILITY_MODE_ICONS = Object.freeze({
  hide: ['fas', 'eye-slash'],
  collapsed: ['fas', 'angle-right'],
  expanded: ['fas', 'angle-down'],
})

export const BLOCKED_ITEMS_MODE_ICONS = Object.freeze({
  hide: ['fas', 'eye-slash'],
  blur: ['fas', 'blur'],
  show: ['fas', 'eye'],
})

export const MEDIA_FORMAT_ICONS = Object.freeze({
  dash: ['fas', 'film'],
  legacy: ['fas', 'file-video'],
  audio: ['fas', 'headphones'],
})

/**
 * The option icons of a select, in the order of its values.
 * @param {readonly unknown[]} values
 * @param {Readonly<Record<string, string[]>>} icons
 * @returns {(string[] | null)[]}
 */
export function getOptionIcons(values, icons) {
  return values.map(value => icons[value] ?? null)
}
